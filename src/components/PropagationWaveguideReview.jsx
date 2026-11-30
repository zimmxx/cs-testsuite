export default function PropagationWaveguideReview({ chip, onChange }) {
  if (!chip) return null;

  const waveguides = chip.transmissionSeries || [];
  const excluded = chip.excludedWaveguideIds || [];
  const includedCount = waveguides.filter((item) => !item.excluded).length;

  return (
    <section className="propagation-waveguide-review" aria-label={`Waveguides in fit for ${chip.chipId}`}>
      <div className="analysis-card-head">
        <div>
          <strong>Waveguides in fit · {chip.chipId}</strong>
          <p>Uncheck a waveguide to refit this chip at every wavelength.</p>
        </div>
        <button type="button" className="ghost-action" disabled={!excluded.length} onClick={() => onChange(chip.chipId, [])}>Include all waveguides</button>
      </div>
      <div className="propagation-waveguide-options">
        {waveguides.map((item) => {
          const id = String(item.waveguideId);
          return (
            <label key={id} className={item.excluded ? "waveguide-choice excluded" : "waveguide-choice"}>
              <input type="checkbox" checked={!item.excluded}
                aria-label={`Include ${id} in fit for chip ${chip.chipId}`}
                onChange={(event) => onChange(chip.chipId, event.target.checked
                  ? excluded.filter((excludedId) => excludedId !== id)
                  : [...excluded, id])} />
              <span><strong>{id}</strong><small>{item.lengthMm == null ? "Length unavailable" : `${Number(item.lengthMm).toFixed(2)} mm`}</small></span>
            </label>
          );
        })}
      </div>
      <p role="status">
        {includedCount} of {waveguides.length} waveguides included.
        {!chip.fit && " The fit requires data from at least two distinct included lengths in the wavelength window."}
      </p>
    </section>
  );
}
