import { useEffect, useRef } from "react";
import type { Message } from "../reducer";
import "./OwnerReply.css";
import { site } from "../../site";

type Owner = Extract<Message, { kind: "owner" }>;

// NEW stays until half the block has been in view for a full second.
export function OwnerReply({ message, onSeen }: { message: Owner; onSeen: (id: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (message.seen || !el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        clearTimeout(timer);
        if (entry?.isIntersecting) timer = setTimeout(() => onSeen(message.id), 1000);
      },
      { threshold: 0.5 },
    );
    observer.observe(el);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [message.id, message.seen, onSeen]);

  return (
    <article ref={ref} className="owner-reply" aria-label={`Reply from ${site.ownerName}`}>
      <div className="owner-reply__head">
        <span className="owner-reply__label">REPLY FROM {site.ownerName.toUpperCase()}</span>
        {!message.seen && <span className="owner-reply__new">NEW</span>}
      </div>
      <p>{message.text}</p>
    </article>
  );
}
