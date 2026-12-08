/**
 * Audio files for the deck. Drop royalty-free/original files in
 * web/public/audio/ and list them here. When empty, the deck plays the
 * generative tracks from ./synth.ts instead.
 */
export type FileTrack = { title: string; artist?: string; src: string };
export const FILE_TRACKS: FileTrack[] = [
  // { title: 'Track name', artist: 'Artist', src: '/audio/track.mp3' },
];
