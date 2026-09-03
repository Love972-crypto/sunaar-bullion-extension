export function unwrapRuntimeResponse(response) {
  if (response?.ok !== true) return null;
  return response.data ?? null;
}
