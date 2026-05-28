// HttpError — thrown when a response is not ok (4xx/5xx).

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: unknown,
    public readonly method: string,
    public readonly path: string,
  ) {
    super(`HTTP ${status} ${method} ${path}`);
    this.name = "HttpError";
  }
}
