export {};

declare global {
  interface Window {
    eeds: {
      invoke: (channel: string, payload?: unknown) => Promise<any>;
      onProgress: (handler: (event: any) => void) => () => void;
    };
  }
}
