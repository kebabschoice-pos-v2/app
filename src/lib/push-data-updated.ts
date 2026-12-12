export const PUSH_DATA_UPDATED_EVENT = "push:data-updated";

export type PushDataUpdatedDetail = Record<string, unknown>;

export function dispatchPushDataUpdated(data: PushDataUpdatedDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("push:data-updated", { detail: data }));
}

export function listenForPushDataUpdated(
  listener: (data: PushDataUpdatedDetail) => void,
): () => void {
  if (typeof window === "undefined") return () => {};

  const handleEvent = (event: Event) => {
    listener((event as CustomEvent<PushDataUpdatedDetail>).detail || {});
  };
  window.addEventListener(PUSH_DATA_UPDATED_EVENT, handleEvent);
  return () => window.removeEventListener(PUSH_DATA_UPDATED_EVENT, handleEvent);
}