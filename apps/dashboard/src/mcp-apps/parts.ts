import { CHECK_LABEL } from '../checks';
import { fill, h, notice } from '../dom';
import { Host, ToolError } from './bridge';
import { timecode } from './player';

/** Pieces the four views share: the QA list, the steer box (approve / request changes) and the view shell. */

export interface QaItem {
  label: string;
  status: 'pass' | 'warn' | 'fail' | 'skip';
  detail?: string;
  /** Seconds into the video and the scenes it touches, for issues with a place. */
  at?: { seconds: number; scenes: string[] };
}

const STATUS_WORD: Record<QaItem['status'], string> = { pass: 'Passed', warn: 'Warning', fail: 'Failed', skip: 'Skipped' };

/** A render's checks (#294): the checks map, each picture issue with its time and scenes, and the caption rules. */
export function renderQa(qa: any): QaItem[] {
  const items: QaItem[] = [];
  for (const [k, v] of Object.entries((qa?.checks ?? {}) as Record<string, unknown>)) {
    const status = v === 'pass' ? 'pass' : v === 'skipped' ? 'skip' : v === 'warn' ? 'warn' : 'fail';
    items.push({ label: CHECK_LABEL[k] ?? k, status, ...(status === 'fail' && typeof v === 'string' && v !== 'fail' ? { detail: v } : {}) });
  }
  for (const i of (qa?.videoQa?.issues ?? []) as Array<{ severity: string; message: string; startSeconds: number; scenes: string[] }>) {
    items.push({ label: i.message, status: i.severity === 'error' ? 'fail' : 'warn', at: { seconds: i.startSeconds, scenes: i.scenes ?? [] } });
  }
  for (const i of (qa?.captions?.qa?.issues ?? []) as Array<{ message?: string; rule?: string }>) items.push({ label: i.message ?? i.rule ?? 'Caption rule', status: 'warn' });
  for (const f of (qa?.qaFailure?.failures ?? []) as Array<{ message: string }>) items.push({ label: f.message, status: 'fail' });
  return items;
}

/** The list, worst first; an issue with a time is a button that shows that moment when `seek` is given. */
export function qaList(items: QaItem[], fps: number, seek?: (seconds: number) => void): HTMLElement {
  const order = { fail: 0, warn: 1, skip: 2, pass: 3 };
  const sorted = [...items].sort((a, b) => order[a.status] - order[b.status]);
  if (!sorted.length) return h('p', { class: 'empty' }, 'No checks recorded.');
  return h(
    'ul',
    { class: 'checks' },
    sorted.map((i) => {
      const where = i.at ? `${timecode(i.at.seconds * fps, fps)}${i.at.scenes.length ? ` · ${i.at.scenes.join(', ')}` : ''}` : null;
      return h(
        'li',
        { class: i.status },
        h('span', { class: 'dot', 'aria-hidden': 'true' }),
        h('span', null, i.label, i.detail ? h('span', { class: 'sub' }, ` ${i.detail}`) : null),
        where && seek ? h('button', { type: 'button', class: 'btn btn-quiet mono', 'aria-label': `Show ${where}`, onclick: () => seek(i.at!.seconds) }, where) : h('span', { class: 'sub' }, where ?? STATUS_WORD[i.status])
      );
    })
  );
}

export interface SteerOptions {
  /** What is being reviewed, in the chat message ("render run_x of apps-reel"). */
  subject: string;
  approveLabel?: string;
  /** Runs the approval (tool calls) and returns the message for the chat; absent: no approve button. */
  approve?: () => Promise<string>;
  /** Where the person is (a frame and scene), added to a change request. */
  where?: () => string | null;
}

/**
 * Approve / request changes (#354): approving calls the view's tools through the host (scope-checked by the server
 * with the person's own key) and then tells the agent in the chat; a change request goes to the chat as the person's
 * message, with where they were in the video.
 */
export function steer(host: Host, o: SteerOptions): HTMLElement {
  const status = h('p', { class: 'meta steer-status', role: 'status' });
  const note = h('textarea', { id: 'change-note', rows: 3, maxlength: 2000 });
  // Not a <form>: hosts sandbox views without allow-forms, so a submit would never fire.
  const send = h('button', { type: 'button', class: 'btn btn-primary' }, 'Send to the agent');
  const form = h('div', { class: 'change-form', role: 'group', 'aria-label': 'Request changes', hidden: true }, h('label', { for: 'change-note' }, 'What should change'), note, h('div', { class: 'actions' }, send, h('button', { type: 'button', class: 'btn btn-quiet', onclick: () => (form.hidden = true) }, 'Close')));
  const busy = (b: boolean) => {
    for (const el of box.querySelectorAll('button')) (el as HTMLButtonElement).disabled = b;
  };
  const fail = (what: string, e: unknown) => fill(status, notice(`${what}: ${e instanceof ToolError || e instanceof Error ? e.message : String(e)}`, 'error'));
  send.addEventListener('click', async () => {
    const text = note.value.trim();
    if (!text) {
      note.focus();
      return fill(status, 'Write what should change first.');
    }
    const where = o.where?.();
    busy(true);
    try {
      await host.message(`Please change ${o.subject}${where ? ` at ${where}` : ''}: ${text}`);
      fill(status, 'Sent to the agent.');
      note.value = '';
      form.hidden = true;
    } catch (err) {
      fail('Not sent', err);
    } finally {
      busy(false);
    }
  });
  const approve = o.approve
    ? h('button', {
        type: 'button',
        class: 'btn btn-primary',
        onclick: async () => {
          busy(true);
          fill(status, 'Approving');
          try {
            const text = await o.approve!();
            await host.updateContext(text);
            await host.message(text);
            fill(status, 'Approved. The agent has the go-ahead.');
          } catch (err) {
            fail('Not approved', err);
          } finally {
            busy(false);
          }
        },
      }, o.approveLabel ?? 'Approve')
    : null;
  const box: HTMLElement = h(
    'section',
    { class: 'steer', 'aria-label': 'Your decision' },
    h('div', { class: 'actions' }, approve, h('button', { type: 'button', class: approve ? 'btn' : 'btn btn-primary', onclick: () => ((form.hidden = false), note.focus()) }, 'Request changes')),
    form,
    status
  );
  return box;
}

/** Start a view: the shell, the handshake, and `show` for each tool result (the first and any later one). */
export function startView(name: string, title: string, show: (host: Host, root: HTMLElement, r: import('./bridge').ToolResult) => void | Promise<void>): Host {
  const root = h('main', { class: 'app' }, h('h1', null, title), h('p', { class: 'meta', role: 'status' }, 'Waiting for the result'));
  document.body.append(root);
  const host = new Host();
  host.ontoolresult = (r) => {
    Promise.resolve(show(host, root, r)).catch((e) => fill(root, h('h1', null, title), notice(e instanceof Error ? e.message : String(e), 'error')));
  };
  host.ontoolcancelled = (reason) => fill(root, h('h1', null, title), notice(`The tool call was cancelled: ${reason}`));
  void host.connect(name).catch(() => fill(root, h('h1', null, title), notice('This view needs an MCP Apps host.', 'error')));
  return host;
}

/** The view data the server put next to the answer (signed links and timeline), or null. */
export const viewOf = (r: import('./bridge').ToolResult): any => (r._meta?.['renderweld/view'] as any) ?? null;
