import {
  Clock,
  ChevronRight,
  Play,
  RotateCcw,
  CheckCircle2,
  Lock,
  Target,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import type { Lab, Difficulty } from '@/data/labs';
import { getMaxScore } from '@/lib/labStore';

const difficultyConfig: Record<
  Difficulty,
  { badge: string; bar: string; glow: string }
> = {
  Easy: {
    badge: 'bg-success/10 text-success border-success/20',
    bar: 'bg-success',
    glow: 'group-hover:shadow-[0_0_20px_-5px_hsl(142_71%_45%/0.3)]',
  },
  Medium: {
    badge: 'bg-warning/10 text-warning border-warning/20',
    bar: 'bg-warning',
    glow: 'group-hover:shadow-[0_0_20px_-5px_hsl(38_92%_50%/0.3)]',
  },
  Hard: {
    badge: 'bg-destructive/10 text-destructive border-destructive/20',
    bar: 'bg-destructive',
    glow: 'group-hover:shadow-[0_0_20px_-5px_hsl(0_84%_60%/0.3)]',
  },
};

const categoryIcons: Record<string, string> = {
  'Web Security': '🌐',
  'Network Security': '📡',
  'Network Defense': '🛡️',
  'System Security': '🖥️',
  Cryptography: '🔐',
  'Social Engineering': '🎭',
  'Binary Exploitation': '💾',
};

export type LabCardStatus = 'Not Started' | 'In Progress' | 'Completed';

interface LabCardProps {
  lab: Lab;
  status: LabCardStatus;
  progressPercent: number;
  earnedScore: number;
  index: number;
  onOpen: (lab: Lab) => void;
}

export function LabCard({
  lab,
  status,
  progressPercent,
  earnedScore,
  index,
  onOpen,
}: LabCardProps) {
  const diff = difficultyConfig[lab.difficulty];
  const isCompleted = status === 'Completed';
  const isInProgress = status === 'In Progress';
  const categoryIcon = categoryIcons[lab.category] ?? '🔬';
  const maxScore = getMaxScore(lab);

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.06, duration: 0.4 }}
      className={cn(
        'group relative bg-card/60 border border-border/50 rounded-2xl overflow-hidden',
        'transition-all duration-300 hover:bg-card hover:border-primary/30',
        'flex flex-col',
        diff.glow,
      )}
    >
      {/* Top accent line based on difficulty */}
      <div className={cn('h-1 w-full', diff.bar)} />

      <div className="p-5 flex flex-col flex-1">
        {/* Header: category + difficulty */}
        <div className="flex items-center justify-between gap-2 mb-3">
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground bg-muted/60 px-2.5 py-1 rounded-md font-medium">
            <span className="text-sm leading-none">{categoryIcon}</span>
            {lab.category}
          </span>
          <span
            className={cn(
              'px-2.5 py-0.5 rounded-full text-xs font-semibold border',
              diff.badge,
            )}
          >
            {lab.difficulty}
          </span>
        </div>

        {/* Title */}
        <h3 className="font-semibold text-base mb-2 leading-snug group-hover:text-primary transition-colors">
          {lab.title}
        </h3>

        {/* Description */}
        <p className="text-sm text-muted-foreground leading-relaxed mb-4 flex-1 line-clamp-3">
          {lab.description}
        </p>

        {/* Skills tags */}
        <div className="flex flex-wrap gap-1.5 mb-4">
          {lab.skills.map((skill) => (
            <span
              key={skill}
              className="text-[11px] font-mono px-2 py-0.5 rounded bg-primary/5 text-primary/70 border border-primary/10"
            >
              {skill}
            </span>
          ))}
        </div>

        {/* Meta row: time + tasks + score */}
        <div className="flex items-center gap-4 text-xs text-muted-foreground mb-4">
          <span className="inline-flex items-center gap-1.5">
            <Clock size={13} />
            {lab.estimatedTime}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Target size={13} className="text-secondary" />
            {lab.tasks.length} tasks
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 size={13} className="text-secondary" />
            {isCompleted ? (
              <span className="text-success font-medium">{earnedScore}</span>
            ) : (
              maxScore
            )}
            {' pts'}
          </span>
        </div>

        {/* Progress (only if started) */}
        {progressPercent > 0 && (
          <div className="mb-4">
            <div className="flex items-center justify-between mb-1.5">
              <span
                className={cn(
                  'text-xs font-medium',
                  isCompleted
                    ? 'text-success'
                    : isInProgress
                      ? 'text-secondary'
                      : 'text-muted-foreground',
                )}
              >
                {isCompleted
                  ? 'Completed'
                  : isInProgress
                    ? 'In Progress'
                    : 'Started'}
              </span>
              <span className="text-xs text-muted-foreground font-mono">
                {progressPercent}%
              </span>
            </div>
            <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
              <div
                className={cn(
                  'h-full rounded-full transition-all duration-700',
                  isCompleted ? 'bg-success' : 'bg-secondary',
                )}
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}

        {/* Action button */}
        <button
          onClick={() => onOpen(lab)}
          className={cn(
            'mt-auto w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all',
            isCompleted
              ? 'bg-success/10 border border-success/30 text-success hover:bg-success/20'
              : isInProgress
                ? 'bg-secondary/10 border border-secondary/30 text-secondary hover:bg-secondary/20'
                : 'bg-primary text-primary-foreground border border-primary/50 hover:bg-primary/90 hover:shadow-[0_0_20px_-5px_hsl(258_91%_66%/0.5)]',
          )}
        >
          {isCompleted ? (
            <>
              <RotateCcw size={15} />
              Review Lab
            </>
          ) : isInProgress ? (
            <>
              <Play size={15} />
              Continue Lab
            </>
          ) : (
            <>
              <Lock size={14} />
              Start Lab
            </>
          )}
          <ChevronRight size={15} />
        </button>
      </div>
    </motion.div>
  );
}
