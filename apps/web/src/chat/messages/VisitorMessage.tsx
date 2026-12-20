import "./VisitorMessage.css";

export function VisitorMessage({ text }: { text: string }) {
  return (
    <div className="visitor-message">
      <span className="visually-hidden">You asked: </span>
      {text}
    </div>
  );
}
