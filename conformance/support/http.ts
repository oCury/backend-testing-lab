// A thin fetch wrapper: the suite only speaks HTTP to the server under test.
export interface ApiRequest {
  readonly token?: string;
  readonly json?: unknown;
  readonly rawBody?: string | Uint8Array;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface ApiResponse {
  readonly status: number;
  readonly text: string;
  readonly contentType: string | null;
  json(): unknown;
}

export interface AppointmentData {
  readonly id: string;
  readonly doctor_id: string;
  readonly patient_id: string;
  readonly scheduled_at: string;
  readonly status: string;
}

export async function call(baseUrl: string, method: string, path: string, request: ApiRequest = {}): Promise<ApiResponse> {
  const headers: Record<string, string> = { ...request.headers };
  if (request.token !== undefined) {
    headers.authorization = `Bearer ${request.token}`;
  }
  let body: string | Uint8Array | undefined = request.rawBody;
  if (request.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(request.json);
  }
  const response = await fetch(`${baseUrl}${path}`, { method, headers, ...(body === undefined ? {} : { body }) });
  const text = await response.text();
  return { status: response.status, text, contentType: response.headers.get('content-type'), json: () => JSON.parse(text) as unknown };
}

// The success envelope's data, typed by the caller.
export function dataOf<T = AppointmentData>(response: ApiResponse): T {
  return (response.json() as { data: T }).data;
}
