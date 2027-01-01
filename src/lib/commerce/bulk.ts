import type { Mapping } from './records';
export function rule(domain: unknown, map: unknown) {
  if (typeof domain !== 'string' || (map !== 'alternate' && map !== 'standard'))
    throw Error();
  const value = domain.trim().toLowerCase();
  if (
    value &&
    (value.length > 253 ||
      !/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value))
  )
    throw Error();
  return { auto_domain: value || null, field_map: map as Mapping };
}
export function selection(ids: unknown) {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 50 ||
    new Set(ids).size !== ids.length ||
    ids.some(
      (x) =>
        typeof x !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
          x
        )
    )
  )
    throw Error();
  return ids as string[];
}
