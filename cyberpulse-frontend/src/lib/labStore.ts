import type { Lab, LabProgressState } from '@/data/labs';
import { progressApi, type ApiProgress } from '@/lib/api';

export type ProgressMap = Record<string, LabProgressState>;

function apiToState(p: ApiProgress): LabProgressState {
  return {
    labId: p.lab_id,
    status: p.status,
    answeredTaskIds: p.answered_task_ids,
    earnedPoints: p.earned_points,
    completedAt: p.completed_at ?? undefined,
  };
}

function emptyState(labId: string): LabProgressState {
  return { labId, status: 'Not Started', answeredTaskIds: [], earnedPoints: 0 };
}

/** Fetches progress for every lab the student has touched, keyed by labId. */
export async function getAllProgress(): Promise<ProgressMap> {
  const rows = await progressApi.list();
  const map: ProgressMap = {};
  for (const row of rows) map[row.lab_id] = apiToState(row);
  return map;
}

/** Fetches progress for a single lab (falls back to a fresh "Not Started" state). */
export async function getProgress(labId: string): Promise<LabProgressState> {
  const all = await getAllProgress();
  return all[labId] ?? emptyState(labId);
}

export async function startLab(labId: string): Promise<LabProgressState> {
  const current = await getProgress(labId);
  if (current.status === 'Completed') return current;

  const row = await progressApi.upsert(labId, {
    status: 'In Progress',
    answered_task_ids: current.answeredTaskIds,
    earned_points: current.earnedPoints,
  });
  return apiToState(row);
}

export async function answerTask(
  lab: Lab,
  taskId: string,
  selectedOptionId: string,
): Promise<{ progress: LabProgressState; isCorrect: boolean; newlyAnswered: boolean }> {
  const current = await getProgress(lab.id);

  const task = lab.tasks.find((t) => t.id === taskId);
  if (!task) return { progress: current, isCorrect: false, newlyAnswered: false };

  const isCorrect = task.correctOptionId === selectedOptionId;
  const alreadyAnswered = current.answeredTaskIds.includes(taskId);
  if (alreadyAnswered) return { progress: current, isCorrect, newlyAnswered: false };

  const earnedPoints = current.earnedPoints + (isCorrect ? task.points : 0);
  const answeredTaskIds = [...current.answeredTaskIds, taskId];
  const allAnswered = answeredTaskIds.length >= lab.tasks.length;

  const row = await progressApi.upsert(lab.id, {
    status: allAnswered ? 'Completed' : 'In Progress',
    answered_task_ids: answeredTaskIds,
    earned_points: earnedPoints,
    completed_at: allAnswered ? new Date().toISOString() : current.completedAt ?? null,
  });

  return { progress: apiToState(row), isCorrect, newlyAnswered: true };
}

export async function resetLab(labId: string): Promise<LabProgressState> {
  const row = await progressApi.upsert(labId, {
    status: 'Not Started',
    answered_task_ids: [],
    earned_points: 0,
    completed_at: null,
  });
  return apiToState(row);
}

export function getProgressPercent(lab: Lab, progress: LabProgressState): number {
  if (lab.tasks.length === 0) return 0;
  return Math.round((progress.answeredTaskIds.length / lab.tasks.length) * 100);
}

export function getMaxScore(lab: Lab): number {
  return lab.tasks.reduce((sum, t) => sum + t.points, 0);
}
