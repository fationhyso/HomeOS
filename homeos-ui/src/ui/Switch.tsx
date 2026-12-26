export function Switch({ label, checked, onChange, note }: { label: string; checked: boolean; onChange: (on: boolean) => void; note?: string }) {
  return (
    <label className="setting">
      <span>{label}{note && <small>{note}</small>}</span>
      <input type="checkbox" role="switch" aria-label={label} className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}
