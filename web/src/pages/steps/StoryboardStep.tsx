import { Link } from 'react-router';
import { useProject } from '../../store/project';
import { tc } from '../../lib/format';
import { Notice } from '../../components/ui';
import { StageFooter } from '../../components/StageFooter';
import { SECTION_LABELS } from './ScenesStep';

/** Every scene in order: its picture, its narration and its timing, for one last look before editing. */
export function StoryboardStep() {
  const { scenes, asset } = useProject();
  const missingMedia = scenes.filter((s) => !s.imageAssetId && !s.videoAssetId).length;
  const untimed = scenes.filter((s) => s.startTime == null).length;
  return (
    <div>
      {(missingMedia > 0 || untimed > 0) && (
        <Notice tone="warn" className="mb-3">
          {missingMedia > 0 && (
            <>
              {missingMedia} scene(s) have no picture yet (<Link to="../images" className="underline">Images</Link>).{' '}
            </>
          )}
          {untimed > 0 && (
            <>
              Scene timing needs a voiceover (<Link to="../voice" className="underline">Voice</Link>).
            </>
          )}
        </Notice>
      )}
      <ol className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
        {scenes.map((s, i) => {
          const media = s.mediaType === 'video' && s.videoAssetId ? asset(s.videoAssetId) : asset(s.imageAssetId);
          return (
            <li key={s.id}>
              <div className="relative aspect-[9/16] overflow-hidden rounded-md border border-line bg-panel">
                {media && (media.kind.includes('video') ? <video src={media.url} muted loop autoPlay playsInline className="size-full object-cover" /> : <img src={media.url} alt="" className="size-full object-cover" loading="lazy" />)}
                <span className="tc absolute top-1.5 left-1.5 rounded bg-base/80 px-1.5 text-xs">{i + 1}</span>
                <span className="absolute right-1.5 bottom-1.5 rounded bg-base/80 px-1.5 text-[11px]">{s.mediaType === 'video' && s.videoAssetId ? 'Video' : s.motion.replace('_', ' ')}</span>
              </div>
              <p className="mt-1.5 text-xs text-muted">
                <span className="tc">
                  {tc(s.startTime)} to {tc(s.endTime)}
                </span>
                , {SECTION_LABELS[s.section] ?? s.section}
              </p>
              <p className="mt-0.5 line-clamp-4 text-sm leading-snug">{s.dialogue}</p>
            </li>
          );
        })}
      </ol>
      <StageFooter stage="storyboard" next="timeline" canApprove={!missingMedia && !untimed} />
    </div>
  );
}
