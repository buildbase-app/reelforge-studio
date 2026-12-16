import { bigNumberProps, lowerThirdProps, numberedStepsProps, quoteCardProps } from '@renderweld/project-schema';
import { bigNumber } from './big-number';
import { lowerThird } from './lower-third';
import { numberedSteps } from './numbered-steps';
import { quoteCard } from './quote-card';
import type { ComponentContext, ComponentDom } from './shared';

export { bigNumber, odometer, type DigitColumn } from './big-number';
export { lowerThird } from './lower-third';
export { numberedSteps } from './numbered-steps';
export { quoteCard } from './quote-card';
export { exitTiming, timeScale, type ComponentContext, type ComponentDom } from './shared';

/** The motion component templates (#382) the html engine draws: template id -> builder from raw props. */
export const HTML_COMPONENTS: Record<string, (props: unknown, ctx: ComponentContext) => ComponentDom> = {
  'lower-third': (p, ctx) => lowerThird(lowerThirdProps.parse(p), ctx),
  'numbered-steps': (p, ctx) => numberedSteps(numberedStepsProps.parse(p), ctx),
  'big-number': (p, ctx) => bigNumber(bigNumberProps.parse(p), ctx),
  'quote-card': (p, ctx) => quoteCard(quoteCardProps.parse(p), ctx),
};
