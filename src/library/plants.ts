/** A planta gravada no canto de cada pasta: uma por matéria, no traço do ramo do Acanto. */
import { PLANT_PATHS } from './plantPaths';
import { fold } from './model';
import { SPRIG } from './sprig';

export type Plant = 'ramo' | keyof typeof PLANT_PATHS;

/** suits: começos de palavra que já sugerem a planta. A ligação de cada uma com a matéria é real (ou quase: a camomila é a do estômago). */
export const PLANTS: { id: Plant; name: string; suits: string[] }[] = [
  { id: 'ramo', name: 'Ramo', suits: [] },
  { id: 'dedaleira', name: 'Dedaleira', suits: ['cardio', 'coracao', 'ecg', 'eletrocardio'] },
  { id: 'eucalipto', name: 'Eucalipto', suits: ['pneumo', 'respirat', 'pulm', 'otorrino'] },
  { id: 'camomila', name: 'Camomila', suits: ['gastro', 'digest', 'hepat', 'nutri', 'pediatr'] },
  { id: 'ginkgo', name: 'Ginkgo', suits: ['neuro', 'psiq', 'psic', 'geriat'] },
  { id: 'roma', name: 'Romã', suits: ['gineco', 'obstet', 'mulher', 'embrio', 'reprod'] },
  { id: 'papoula', name: 'Papoula', suits: ['cirurg', 'anest', 'farmaco', 'dor'] },
];

export const plantPath = (id: Plant) => (id === 'ramo' ? SPRIG : PLANT_PATHS[id]);

/** Sem escolha: a planta que combina com o nome da pasta, ou o ramo. */
export function guessPlant(name: string): Plant {
  const words = fold(name).split(/[^a-z0-9]+/);
  const suited = PLANTS.find((p) => p.suits.some((s) => words.some((w) => (s.length < 4 ? w === s : w.startsWith(s)))));
  return suited?.id ?? 'ramo';
}

export const plantOf = (chosen: Record<string, string>, { id, name }: { id: string; name: string }): Plant =>
  PLANTS.find((p) => p.id === chosen[id])?.id ?? guessPlant(name);
