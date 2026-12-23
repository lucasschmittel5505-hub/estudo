import { beforeEach, expect, it, vi } from 'vitest';

type Fake = { onmessage?: (e: { data: unknown }) => void; onerror?: () => void; posted: { id: number }[]; terminated: boolean };
let workers: Fake[];
let client: typeof import('./pdfWorkerClient');

beforeEach(async () => {
  workers = [];
  vi.stubGlobal('document', { visibilityState: 'visible' });
  vi.stubGlobal(
    'Worker',
    class implements Fake {
      posted: { id: number }[] = [];
      terminated = false;
      constructor() {
        workers.push(this);
      }
      postMessage(m: { id: number }) {
        this.posted.push(m);
      }
      terminate() {
        this.terminated = true;
      }
    },
  );
  vi.resetModules();
  client = await import('./pdfWorkerClient');
});

it('se o worker cair, avisa quem esperava e o próximo pedido usa um novo', async () => {
  const first = client.extractInWorker(new Uint8Array(1));
  const second = client.extractInWorker(new Uint8Array(1));
  workers[0].onerror!();
  await expect(first).rejects.toThrow();
  await expect(second).rejects.toThrow();
  expect(workers[0].terminated).toBe(true);
  const third = client.extractInWorker(new Uint8Array(1));
  workers[1].onmessage!({ data: { id: workers[1].posted[0].id, ok: true, extracted: [] } });
  await expect(third).resolves.toEqual([]);
});

it('se o worker travar, desiste depois do tempo limite', async () => {
  vi.useFakeTimers();
  const stuck = expect(client.extractInWorker(new Uint8Array(1))).rejects.toThrow(/demorou/);
  await vi.advanceTimersByTimeAsync(121_000);
  await stuck;
  expect(workers[0].terminated).toBe(true);
  vi.useRealTimers();
});

it('depois de um PDF muito grande, devolve a memória; com um pequeno, continua o mesmo', async () => {
  const answer = (w: Fake) => w.onmessage!({ data: { id: w.posted.at(-1)!.id, ok: true, extracted: [] } });
  const small = client.extractInWorker(new Uint8Array(1));
  answer(workers[0]);
  await small;
  expect(workers[0].terminated).toBe(false);
  const big = client.extractInWorker(new Uint8Array(41 * 1024 ** 2));
  answer(workers[0]);
  await big;
  expect(workers[0].terminated).toBe(true);
});
