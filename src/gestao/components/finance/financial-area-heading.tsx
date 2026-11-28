type FinancialArea = "revenue" | "receipts";

export function FinancialAreaHeading({ active, eyebrow, title, description, value, valueLabel }: {
  active: FinancialArea;
  eyebrow: string;
  title: string;
  description: string;
  value?: string;
  valueLabel?: string;
}) {
  return <header className="financeAreaHeading" data-area={active}>
    <div className="financeAreaHeadingCopy">
      <p>{eyebrow}</p>
      <h1>{title}</h1>
      <span>{description}</span>
    </div>
    {value ? <div className="financeAreaHeadingValue"><strong>{value}</strong><small>{valueLabel}</small></div> : null}
  </header>;
}
