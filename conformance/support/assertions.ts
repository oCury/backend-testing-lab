import { expect } from 'vitest';
import type { ApiResponse } from './http.ts';

// Behavioral-contract §2: output timestamps are always UTC with milliseconds.
export const OUTPUT_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
// Server-generated ids (§2): lower-case canonical version-4 UUIDs (version nibble 4, RFC 9562 variant 10xx).
export const LOWER_CASE_UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// The failure envelope (§3) with a stable code (§5); the message is free text and never asserted.
export function expectFailure(response: ApiResponse, status: number, code: string): void {
  expect({ status: response.status, contentType: response.contentType }).toEqual({ status, contentType: expect.stringMatching(/^application\/json/) as unknown });
  expect(response.json()).toEqual({ success: false, data: null, error: { code, message: expect.any(String) as unknown } });
}

// The success envelope (§3).
export function expectSuccess(response: ApiResponse, status: number, data: unknown): void {
  expect({ status: response.status, contentType: response.contentType }).toEqual({ status, contentType: expect.stringMatching(/^application\/json/) as unknown });
  expect(response.json()).toEqual({ success: true, data, error: null });
}
