"use client";

type Props = {
  hasB: boolean;
  variant: "a" | "b";
  onChange: (variant: "a" | "b") => void;
  hypothesis?: string;
  splitNote?: string;
  showTestLabel?: boolean;
};

export function AbVariantBar({
  hasB,
  variant,
  onChange,
  hypothesis,
  splitNote,
  showTestLabel,
}: Props) {
  if (!hasB) return null;
  return (
    <div className="stack ab-variant-bar" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <div className="tabs" style={{ flexWrap: "wrap", marginBottom: 0 }}>
          <button
            type="button"
            className={`tab ${variant === "a" ? "active" : ""}`}
            onClick={() => onChange("a")}
          >
            Version A
          </button>
          <button
            type="button"
            className={`tab ${variant === "b" ? "active" : ""}`}
            onClick={() => onChange("b")}
          >
            Version B
          </button>
        </div>
        {showTestLabel ? <span className="ab-test-label">A/B test</span> : null}
      </div>
      {hypothesis?.trim() ? (
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          <strong>Hypothesis:</strong> {hypothesis.trim()}
        </p>
      ) : null}
      {splitNote?.trim() ? (
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          {splitNote.trim()}
        </p>
      ) : null}
    </div>
  );
}
