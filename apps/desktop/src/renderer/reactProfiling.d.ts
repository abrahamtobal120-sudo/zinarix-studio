// F7.4.4: React's profiling build (main.tsx) has the same API as react-dom/client, but
// @types/react-dom does not declare the entry.
declare module 'react-dom/profiling' {
  export * from 'react-dom/client';
}
