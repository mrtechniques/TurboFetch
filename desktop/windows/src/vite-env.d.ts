interface TurboFetchJob {
  id: string;
  url: string;
  filename: string;
  destination_dir: string;
  status: string;
  downloaded_bytes?: number;
  total_bytes?: number;
  effective_chunks?: number;
  error_message?: string;
  organized_path?: string;
  priority?: string;
}

interface TurboFetchApi {
  engine: {
    health(): Promise<boolean>;
    jobs(): Promise<TurboFetchJob[]>;
    metrics(jobId: string): Promise<any>;
    create(payload: Record<string, unknown>): Promise<any>;
    action(jobId: string, action: string): Promise<any>;
    settings(payload: Record<string, unknown>): Promise<any>;
  };
  native: {
    selectDirectory(): Promise<string | null>;
    selectFile(): Promise<string | null>;
    openPath(path: string): Promise<string>;
    showItem(path: string): Promise<void>;
  };
  app: { getVersion(): Promise<string> };
}

declare global {
  interface Window {
    turboFetch: TurboFetchApi;
  }
}
