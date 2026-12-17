import { barChartProps, beforeAfterProps, bigNumberProps, checklistProps, countdownProps, ctaEndCardProps, iconRowProps, lineChartProps, lowerThirdProps, numberedStepsProps, quoteCardProps, sectionDividerProps, statGridProps, timelineProps } from '@renderweld/project-schema';
import { calloutProps, featureCardProps, logoRevealProps } from '@renderweld/project-schema';
import { outroProps, tickerProps, titleOverMediaProps } from '@renderweld/project-schema';
import { chatProps, compareProps, deviceFrameProps, pieChartProps, pollProps, tableProps } from '@renderweld/project-schema';
import { barChart } from './bar-chart';
import { beforeAfter } from './before-after';
import { bigNumber } from './big-number';
import { checklist } from './checklist';
import { countdown } from './countdown';
import { ctaEndCard } from './cta-end-card';
import { iconRow } from './icon-row';
import { lineChart } from './line-chart';
import { lowerThird } from './lower-third';
import { numberedSteps } from './numbered-steps';
import { quoteCard } from './quote-card';
import { sectionDivider } from './section-divider';
import { statGrid } from './stat-grid';
import { timeline } from './timeline';
import { callout } from './callout';
import { featureCard } from './feature-card';
import { logoReveal } from './logo-reveal';
import { titleOverMedia } from './title-over-media';
import { ticker } from './ticker';
import { outro } from './outro';
import { pieChart } from './pie-chart';
import { table } from './table';
import { compare } from './compare';
import { deviceFrame } from './device-frame';
import { chat } from './chat';
import { poll } from './poll';
import type { ComponentContext, ComponentDom } from './shared';

export { barChart } from './bar-chart';
export { niceTicks } from './chart';
export { lineChart } from './line-chart';
export { statGrid } from './stat-grid';
export { bigNumber, odometer, type DigitColumn } from './big-number';
export { lowerThird } from './lower-third';
export { numberedSteps } from './numbered-steps';
export { quoteCard } from './quote-card';
export { checklist } from './checklist';
export { timeline } from './timeline';
export { sectionDivider } from './section-divider';
export { countdown } from './countdown';
export { beforeAfter } from './before-after';
export { ctaEndCard } from './cta-end-card';
export { iconRow } from './icon-row';
export { featureCard } from './feature-card';
export { callout } from './callout';
export { logoReveal } from './logo-reveal';
export { titleOverMedia } from './title-over-media';
export { ticker } from './ticker';
export { outro } from './outro';
export { pieChart, pieSlices } from './pie-chart';
export { table } from './table';
export { compare } from './compare';
export { deviceFrame, deviceShape } from './device-frame';
export { chat, chatTimes, readSeconds } from './chat';
export { poll } from './poll';
export { exitTiming, timeScale, type ComponentContext, type ComponentDom } from './shared';

/** The motion component templates (#382) the html engine draws: template id -> builder from raw props. */
export const HTML_COMPONENTS: Record<string, (props: unknown, ctx: ComponentContext) => ComponentDom> = {
  'lower-third': (p, ctx) => lowerThird(lowerThirdProps.parse(p), ctx),
  'numbered-steps': (p, ctx) => numberedSteps(numberedStepsProps.parse(p), ctx),
  'big-number': (p, ctx) => bigNumber(bigNumberProps.parse(p), ctx),
  'quote-card': (p, ctx) => quoteCard(quoteCardProps.parse(p), ctx),
  'bar-chart': (p, ctx) => barChart(barChartProps.parse(p), ctx),
  'line-chart': (p, ctx) => lineChart(lineChartProps.parse(p), ctx),
  'stat-grid': (p, ctx) => statGrid(statGridProps.parse(p), ctx),
  checklist: (p, ctx) => checklist(checklistProps.parse(p), ctx),
  timeline: (p, ctx) => timeline(timelineProps.parse(p), ctx),
  'section-divider': (p, ctx) => sectionDivider(sectionDividerProps.parse(p), ctx),
  countdown: (p, ctx) => countdown(countdownProps.parse(p), ctx),
  'before-after': (p, ctx) => beforeAfter(beforeAfterProps.parse(p), ctx),
  'cta-end-card': (p, ctx) => ctaEndCard(ctaEndCardProps.parse(p), ctx),
  'icon-row': (p, ctx) => iconRow(iconRowProps.parse(p), ctx),
  'feature-card': (p, ctx) => featureCard(featureCardProps.parse(p), ctx),
  callout: (p, ctx) => callout(calloutProps.parse(p), ctx),
  'logo-reveal': (p, ctx) => logoReveal(logoRevealProps.parse(p), ctx),
  'title-over-media': (p, ctx) => titleOverMedia(titleOverMediaProps.parse(p), ctx),
  ticker: (p, ctx) => ticker(tickerProps.parse(p), ctx),
  outro: (p, ctx) => outro(outroProps.parse(p), ctx),
  'pie-chart': (p, ctx) => pieChart(pieChartProps.parse(p), ctx),
  table: (p, ctx) => table(tableProps.parse(p), ctx),
  compare: (p, ctx) => compare(compareProps.parse(p), ctx),
  'device-frame': (p, ctx) => deviceFrame(deviceFrameProps.parse(p), ctx),
  chat: (p, ctx) => chat(chatProps.parse(p), ctx),
  poll: (p, ctx) => poll(pollProps.parse(p), ctx),
};
