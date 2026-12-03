type BrandProps = {
  compact?: boolean;
  onClick?: () => void;
};

export function Brand({ compact = false, onClick }: BrandProps) {
  return (
    <button
      className={`brand ${compact ? "compact" : ""}`}
      onClick={onClick}
      aria-label="Перейти в лобби"
      type="button"
    >
      <span className="brand-mark">66</span>
      <span className="brand-name">
        ШНОПС<span>66</span>
      </span>
    </button>
  );
}
