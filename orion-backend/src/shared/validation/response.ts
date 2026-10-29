/**
 * Envelope de éxito estándar de API.md: { success: true, data }.
 * Usarlo en todos los handlers en vez de `reply.send(data)` directo,
 * para que la forma de la respuesta sea consistente en toda la API.
 */
export function ok<T>(data: T) {
  return { success: true as const, data };
}
