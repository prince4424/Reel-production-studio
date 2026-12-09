/**
 * Website-only (or website-free) generators. The app never automates these sites:
 * it opens them, copies prompts for you, and imports what you download.
 * Free-use notes reflect public pricing pages checked Dec 2026 and change often.
 */
export interface WebWorkflow {
  id: string;
  name: string;
  kind: 'video' | 'image';
  url: string;
  freeUse: string;
  api: string;
  supports: ('text_to_video' | 'image_to_video' | 'text_to_image')[];
  durations: string;
  watermark: string;
  commercial: string;
}

export const WEB_WORKFLOWS: WebWorkflow[] = [
  {
    id: 'kling',
    name: 'Kling AI',
    kind: 'video',
    url: 'https://klingai.com/',
    freeUse: 'Free Basic tier with daily credits on the website (amount varies by account).',
    api: 'Paid API only (prepaid resource packages).',
    supports: ['text_to_video', 'image_to_video'],
    durations: '5 s or 10 s',
    watermark: 'Free-tier videos carry a watermark.',
    commercial: 'Paid plans; check Kling terms.',
  },
  {
    id: 'hailuo',
    name: 'Hailuo (MiniMax)',
    kind: 'video',
    url: 'https://hailuoai.video/',
    freeUse: 'Website offers limited free credits for new/daily users (varies).',
    api: 'Paid API (MiniMax Open Platform).',
    supports: ['text_to_video', 'image_to_video'],
    durations: '6 s or 10 s',
    watermark: 'Free output may be watermarked.',
    commercial: 'Check MiniMax terms; paid plans for commercial use.',
  },
  {
    id: 'pixverse',
    name: 'PixVerse',
    kind: 'video',
    url: 'https://app.pixverse.ai/',
    freeUse: 'Website gives a small daily credit allowance on the free plan.',
    api: 'Paid API.',
    supports: ['text_to_video', 'image_to_video'],
    durations: '5 s or 8 s',
    watermark: 'Free output is watermarked.',
    commercial: 'Paid plans.',
  },
  {
    id: 'runway',
    name: 'Runway',
    kind: 'video',
    url: 'https://app.runwayml.com/',
    freeUse: 'One-time trial credits on the free plan (not renewing).',
    api: 'Paid API (credits).',
    supports: ['text_to_video', 'image_to_video'],
    durations: '5 s or 10 s',
    watermark: 'Free plan output is watermarked.',
    commercial: 'Paid plans.',
  },
  {
    id: 'flow',
    name: 'Google Flow / Gemini app (Veo)',
    kind: 'video',
    url: 'https://labs.google/fx/tools/flow',
    freeUse: 'Limited free use depends on your Google account and region; higher limits need Google AI plans.',
    api: 'Gemini API (paid tier only), available in this app as the "Google Veo" provider.',
    supports: ['text_to_video', 'image_to_video'],
    durations: '8 s',
    watermark: 'Visible and SynthID watermarks.',
    commercial: 'Check Google terms.',
  },
  {
    id: 'any-image',
    name: 'Any image website',
    kind: 'image',
    url: 'https://www.google.com/search?q=free+ai+image+generator',
    freeUse: 'Use any image site you trust, or your own photos.',
    api: '-',
    supports: ['text_to_image'],
    durations: '-',
    watermark: 'Depends on the site.',
    commercial: 'Depends on the site.',
  },
];
