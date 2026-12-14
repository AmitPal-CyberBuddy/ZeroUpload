import type { FixturePreset, LibraryGroup } from './presets';
import { FIXTURE_PRESETS, LIBRARY_GROUPS } from './presets';
import { Icon } from '../../components/ui/Icon';

interface FixtureLibraryProps {
  activePresetId: string | null;
  /** Applying a preset replaces the configuration; every axis stays editable. */
  onApply: (preset: FixturePreset) => void;
}

/**
 * Left pane: the test library, grouped by objective rather than by file type.
 * Quick presets sit on top; the rest are collapsed inside native
 * `<details>` sections so the pane scrolls like a checklist.
 */
export function FixtureLibrary({ activePresetId, onApply }: FixtureLibraryProps) {
  const quick: LibraryGroup | undefined = LIBRARY_GROUPS.find((group) => group.id === 'quick');
  const detailed = LIBRARY_GROUPS.filter((group) => group.id !== 'quick');

  return (
    <section className="fx-pane fx-pane--library" aria-labelledby="fx-library-title">
      <div className="fx-pane__head">
        <h2 id="fx-library-title">
          <Icon name="grid" size={16} /> Test library
        </h2>
      </div>

      {quick ? <PresetGroup group={quick} activePresetId={activePresetId} onApply={onApply} /> : null}

      <div className="fx-library__rest">
        {detailed.map((group) => (
          <details key={group.id} className="fx-library__details">
            <summary>{group.label}</summary>
            <PresetGroup group={group} activePresetId={activePresetId} onApply={onApply} />
          </details>
        ))}
      </div>
    </section>
  );
}

function PresetGroup({
  group,
  activePresetId,
  onApply,
}: {
  group: LibraryGroup;
  activePresetId: string | null;
  onApply: (preset: FixturePreset) => void;
}) {
  const presets = FIXTURE_PRESETS.filter((preset) => preset.group === group.id);

  return (
    <ul className="fx-presets" aria-label={group.label}>
      {presets.map((preset) => (
        <li key={preset.id}>
          <button
            type="button"
            className={`fx-preset${preset.id === activePresetId ? ' is-active' : ''}`}
            aria-pressed={preset.id === activePresetId}
            onClick={() => onApply(preset)}
          >
            <span className="fx-preset__label">{preset.label}</span>
            <span className="fx-preset__hint">{preset.hint}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
