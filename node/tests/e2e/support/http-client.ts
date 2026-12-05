// A thin fetch wrapper: the E2E tests speak plain HTTP to the listening server.
export interface ApiResponse {
  readonly status: number;
  readonly text: string;
  readonly contentType: string | null;
  // Same shape as Fastify's inject response: the caller names the type it expects to read.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  json<T = Record<string, unknown>>(): T;
}

export interface ApiRequest {
  readonly token?: string;
  readonly json?: unknown;
  readonly rawBody?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export async function call(baseUrl: string, method: string, path: string, request: ApiRequest = {}): Promise<ApiResponse> {
  const headers: Record<string, string> = { ...request.headers };
  if (request.token !== undefined) {
    headers.authorization = `Bearer ${request.token}`;
  }
  let body: string | undefined = request.rawBody;
  if (request.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(request.json);
  }
  const response = await fetch(`${baseUrl}${path}`, { method, headers, ...(body === undefined ? {} : { body }) });
  const text = await response.text();
  return {
    status: response.status,
    text,
    contentType: response.headers.get('content-type'),
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
    json: <T>() => JSON.parse(text) as T,
  };
}
