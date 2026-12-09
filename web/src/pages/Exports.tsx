import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, errorText } from '../lib/api';
import { ago, tc } from '../lib/format';
import { Notice, Spinner } from '../components/ui';
import type { Asset } from '../types';

type ExportItem = Asset & { projectId: string; projectName: string };

export function ExportsPage() {
  const [items, setItems] = useState<ExportItem[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.get('/api/exports').then((d) => setItems(d.exports)).catch((e) => setError(errorText(e)));
  }, []);

  return (
    <main className="mx-auto max-w-4xl px-3 py-5 sm:px-5 sm:py-8">
      <h1 className="wide mb-4 text-2xl font-semibold">Export history</h1>
      {error && <Notice tone="error">{error}</Notice>}
      {!items ? (
        <Spinner />
      ) : items.length === 0 ? (
        <p className="text-muted">No exports yet. Finished MP4s from every project are listed here.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {items.map((e) => (
            <li key={e.id}>
              <video src={e.url} preload="metadata" controls playsInline className="w-full rounded-md border border-line bg-black" />
              <Link to={`/p/${e.projectId}/export`} className="mt-1.5 block truncate text-sm">
                {e.projectName}
              </Link>
              <p className="tc text-xs text-muted">
                {e.width}×{e.height}, {tc(e.duration)}, {ago(e.createdAt)}
              </p>
              <a href={`${e.url}?download=1`} className="text-sm text-tungsten">
                Download MP4
              </a>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
