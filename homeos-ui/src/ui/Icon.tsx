const PATHS = {
  search: 'M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11M13.2 13.2 17 17', plus: 'M10 4v12M4 10h12', close: 'm5 5 10 10M15 5 5 15',
  back: 'm12 4.5-5.5 5.5 5.5 5.5', chart: 'M4 16V9M8.5 16V4M13 16v-6M17 16V7', gear: 'm10 2.5 6.5 3.75v7.5L10 17.5l-6.5-3.75v-7.5zM10 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5',
  user: 'M10 3.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4M4 17c.6-3.4 3-5 6-5s5.4 1.6 6 5',
  sliders: 'M3 6h7M14 6h3M3 14h3M10 14h7M12 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4M8 12a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
  terminal: 'M5.5 3.5h9a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3M6 8l2.500 2L6 12M10.500 12.500H14',
  usb: 'M7 8V3.500h6V8M5.500 8h9v5a3 3 0 0 1-3 3h-3a3 3 0 0 1-3-3zM10 16v2', eject: 'M10 4l6 7H4zM4 15h12',
  bug: 'M10 6a3.500 3.500 0 0 1 3.500 3.500v3a3.500 3.500 0 0 1-7 0v-3A3.500 3.500 0 0 1 10 6M3 8l3.500 1.500M17 8l-3.500 1.500M3 15l3.500-1.500M17 15l-3.500-1.500M8 6 7 3.500M12 6l1-2.500',
  chat: 'M3 5.500a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3v-3a2 2 0 0 1-2-2z', code: 'm7 6-4 4 4 4M13 6l4 4-4 4',
  folder: 'M3 6a2 2 0 0 1 2-2h3l2 2h5a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  more: 'M4.5 10h.01M10 10h.01M15.500 10h.01',
  share: 'M10 12V3M6.500 6 10 3l3.500 3M4 11v5.500h12V11',
} as const
export type IconName = keyof typeof PATHS
export const Icon = ({ name }: { name: IconName }) => <svg className="icon" viewBox="0 0 20 20" aria-hidden="true"><path d={PATHS[name]} /></svg>
