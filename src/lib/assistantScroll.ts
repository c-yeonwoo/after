export function revealInConversation(
  element: HTMLElement | null,
  alignment: "end" | "center" | "nearest",
) {
  const main = element?.closest<HTMLElement>("[data-assistant-scroll], main");
  if (!element || !main) return;
  const box = element.getBoundingClientRect();
  const viewport = main.getBoundingClientRect();
  if (alignment === "nearest" && box.top >= viewport.top && box.bottom <= viewport.bottom) return;
  const offset =
    alignment === "center"
      ? (main.clientHeight - box.height) / 2
      : alignment === "end" || box.bottom > viewport.bottom
        ? main.clientHeight - box.height
        : 0;
  // Scroll only the app body; scrollIntoView also moves outer frames and can
  // push the persistent header offscreen on a phone.
  main.scrollTo({ top: main.scrollTop + box.top - viewport.top - offset, behavior: "instant" });
}
