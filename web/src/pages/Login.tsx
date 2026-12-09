import { useState } from 'react';
import { Clapperboard } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { Button, Input, Notice } from '../components/ui';

export function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/api/auth/login', { password });
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center px-5">
      <form onSubmit={submit} className="w-full max-w-xs space-y-4">
        <div className="flex items-center gap-2">
          <span className="grid size-9 place-items-center rounded-md bg-tungsten text-[#1a1206]">
            <Clapperboard className="size-5" />
          </span>
          <h1 className="wide text-xl font-semibold">Reel Studio</h1>
        </div>
        <Input type="password" autoFocus placeholder="App password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <Notice tone="error">{error}</Notice>}
        <Button variant="primary" className="w-full" busy={busy} type="submit">
          Sign in
        </Button>
      </form>
    </main>
  );
}
