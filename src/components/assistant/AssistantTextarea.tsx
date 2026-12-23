import { useLayoutEffect, type ComponentProps, type RefObject } from "react";

function fitContent(field: HTMLTextAreaElement) {
  const style = getComputedStyle(field);
  const borders = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
  field.style.height = "auto";
  field.style.height = `${field.scrollHeight + borders}px`;
}

/** Content grows upward with the footer; CSS caps height before it hides the conversation. */
export function AssistantTextarea({
  inputRef,
  ...props
}: ComponentProps<"textarea"> & { inputRef: RefObject<HTMLTextAreaElement | null> }) {
  useLayoutEffect(() => {
    if (inputRef.current) fitContent(inputRef.current);
  }, [inputRef, props.value]);

  useLayoutEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    // Text scaling changes padding and line metrics even when the outer
    // width stays fixed. Avoid resizing inside WebKit's observer delivery.
    let previous = "";
    let frame = 0;
    const observer = new ResizeObserver(([entry]) => {
      const style = getComputedStyle(field);
      const metrics = [entry.contentRect.width, style.fontSize, style.lineHeight].join("/");
      if (metrics === previous) return;
      previous = metrics;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitContent(field));
    });
    observer.observe(field);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [inputRef]);

  return <textarea {...props} ref={inputRef} rows={1} />;
}
