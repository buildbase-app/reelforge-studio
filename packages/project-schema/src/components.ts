import { z } from 'zod';
import { builtinMediaRefs, templateMediaProps } from './assetRefs';
import { hexColor } from './common';
import { numberLocale } from './number-format';
import type { TemplateDefinition, ThemeTokenName } from './templates';

/**
 * The motion component library (#382): small, single-purpose templates (a
 * lower third, numbered steps, a big number, a quote card, ...) with strict
 * props, catalogue metadata (#381: title, jobs, tags, examples, and per-field
 * `role` and `maxChars` guidance in the JSON Schema), theme tokens only, and
 * layout in units inside the content safe area, so each one reflows at every
 * output size. The html engine draws them (packages/engine-html/src/components);
 * every animation is a CSS animation the renderer seeks to frame / fps.
 */

/** What a template is for (#381). An agent filters the catalogue by these. */
export const TEMPLATE_JOBS = ['hook', 'title', 'list', 'explain', 'compare', 'quote', 'data', 'demo', 'lower-third', 'transition', 'end-card'] as const;
export type TemplateJob = (typeof TEMPLATE_JOBS)[number];

/** Per-field catalogue metadata (#381), emitted into the props JSON Schema. `maxChars` is guidance; the hard limit is `maxLength`. */
type FieldRole = 'content' | 'style' | 'timing' | 'layout';
const field = (role: FieldRole, description: string, extra: { maxChars?: number; example?: unknown } = {}) => ({ role, description, ...extra });

/** Scene-level colour overrides every built-in template has (the theme decides otherwise). */
const colourOverrides = {
  accent: hexColor.optional().meta(field('style', 'Overrides the theme accent colour for this scene')),
  background: hexColor.optional().meta(field('style', 'Overrides the theme background colour for this scene')),
};

export const lowerThirdProps = z
  .object({
    name: z.string().min(1).max(48).meta(field('content', 'The person or place named, on one line', { maxChars: 28, example: 'Amara Okafor' })),
    title: z.string().max(80).optional().meta(field('content', 'Role, organisation or location under the name; wraps to two lines at most', { maxChars: 48, example: 'Head of climate research' })),
    align: z.enum(['left', 'right']).default('left').meta(field('layout', 'Which bottom corner of the safe area the plate sits in')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

export const numberedStepsProps = z
  .object({
    title: z.string().max(60).optional().meta(field('content', 'Heading above the steps', { maxChars: 40, example: 'Ship a release in three steps' })),
    steps: z
      .array(
        z
          .object({
            title: z.string().min(1).max(48).meta(field('content', 'What to do, as a short imperative', { maxChars: 28, example: 'Tag the commit' })),
            body: z.string().max(100).optional().meta(field('content', 'One line of detail', { maxChars: 64 })),
          })
          .strict()
      )
      .min(2)
      .max(5)
      .meta(field('content', '2-5 steps, numbered 1 to n and revealed in order')),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

export const bigNumberProps = z
  .object({
    value: z.number().finite().min(-1e12).max(1e12).meta(field('content', 'The number the counter lands on', { example: 48210 })),
    from: z.number().finite().min(-1e12).max(1e12).default(0).meta(field('content', 'Where the counter starts (default 0)')),
    decimals: z.number().int().min(0).max(3).default(0).meta(field('content', 'Fraction digits shown')),
    prefix: z.string().max(4).optional().meta(field('content', 'Before the number, e.g. a currency sign', { example: '$' })),
    suffix: z.string().max(8).optional().meta(field('content', 'After the number, e.g. % or a unit', { example: '%' })),
    label: z.string().min(1).max(80).meta(field('content', 'What the number counts', { maxChars: 48, example: 'Orders shipped in October' })),
    context: z.string().max(80).optional().meta(field('content', 'A comparison that gives the number meaning', { maxChars: 40, example: '+12% vs September' })),
    locale: numberLocale.optional().meta(field('style', 'BCP 47 tag for digit grouping and digits (default en-US)', { example: 'de-DE' })),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

export const quoteCardProps = z
  .object({
    quote: z.string().min(1).max(240).meta(field('content', 'The quotation, without quotation marks (the card draws them)', { maxChars: 160 })),
    author: z.string().min(1).max(60).meta(field('content', 'Who said it', { maxChars: 32, example: 'Grace Hopper' })),
    source: z.string().max(80).optional().meta(field('content', 'Role, publication or year', { maxChars: 48 })),
    ...colourOverrides,
    ...templateMediaProps,
  })
  .strict();

export type LowerThirdProps = z.infer<typeof lowerThirdProps>;
export type NumberedStepsProps = z.infer<typeof numberedStepsProps>;
export type BigNumberProps = z.infer<typeof bigNumberProps>;
export type QuoteCardProps = z.infer<typeof quoteCardProps>;

const TOKENS = ['colors.background', 'colors.surface', 'colors.text', 'colors.mutedText', 'colors.accent', 'fontFamily', 'headingWeight', 'motionSpeed'] as const satisfies readonly ThemeTokenName[];
const MEDIA = ' Optional `media` (a background image or video) and `logo`.';

export const COMPONENT_TEMPLATES = {
  'lower-third': {
    engine: 'html',
    title: 'Lower third',
    jobs: ['lower-third'],
    tags: ['name', 'caption', 'overlay', 'interview'],
    description:
      'A name and an optional title on a surface plate in a bottom corner of the safe area; an accent bar draws, the plate wipes open, the text rises in, and it leaves in the last half second. Paint no background with `output.alpha` to overlay it on other footage. 2-15 s.' + MEDIA,
    props: lowerThirdProps,
    minSeconds: 2,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      { name: 'Amara Okafor', title: 'Head of climate research, North Sea Institute' },
      { name: 'Lisbon, Portugal', align: 'right' },
    ],
  },
  'numbered-steps': {
    engine: 'html',
    title: 'Numbered steps',
    jobs: ['list', 'explain'],
    tags: ['steps', 'how-to', 'process', 'sequence'],
    description:
      'An optional heading and 2-5 numbered steps (title and one line of detail) revealed in order, joined by an accent line that draws from one step to the next. Stacked on tall and square frames; on wide ones side by side (2-3 steps) or in two columns (4-5); text shrinks to fit. 3-20 s.' + MEDIA,
    props: numberedStepsProps,
    minSeconds: 3,
    maxSeconds: 20,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      {
        title: 'Ship a release in three steps',
        steps: [
          { title: 'Tag the commit', body: 'Use the version number from the changelog' },
          { title: 'Run the release job', body: 'It builds, signs and uploads the image' },
          { title: 'Announce it', body: 'Post the notes where your users read them' },
        ],
      },
    ],
  },
  'big-number': {
    engine: 'html',
    title: 'Big number',
    jobs: ['data', 'hook'],
    tags: ['counter', 'odometer', 'stat', 'kpi', 'number'],
    description:
      'One figure that counts up from `from` to `value` with rolling digits (an odometer), with a prefix or suffix, a label and an optional comparison. Digits and grouping follow `locale`. The figure shrinks to fit. 1.5-10 s.' + MEDIA,
    props: bigNumberProps,
    minSeconds: 1.5,
    maxSeconds: 10,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      { value: 48210, label: 'Orders shipped in October', context: '+12% vs September' },
      { value: 99.95, decimals: 2, suffix: '%', label: 'Uptime over the last 90 days' },
      { value: 1234567.5, decimals: 1, prefix: '€', label: 'Raised for the community garden', locale: 'de-DE' },
    ],
  },
  'quote-card': {
    engine: 'html',
    title: 'Quote card',
    jobs: ['quote'],
    tags: ['quote', 'testimonial', 'citation'],
    description:
      'A quotation with an accent opening mark; the words ink in at reading pace, then the author and source appear under an accent rule. The quote shrinks to fit. 3-15 s.' + MEDIA,
    props: quoteCardProps,
    minSeconds: 3,
    maxSeconds: 15,
    themeTokens: TOKENS,
    mediaAssets: builtinMediaRefs,
    examples: [
      { quote: 'The most dangerous phrase in the language is: we have always done it this way.', author: 'Grace Hopper', source: 'Computer scientist' },
    ],
  },
} as const satisfies Record<string, TemplateDefinition>;
