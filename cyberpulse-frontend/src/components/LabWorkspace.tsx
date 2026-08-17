import { useState, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft,
  Clock,
  Target,
  CheckCircle2,
  XCircle,
  ChevronRight,
  ChevronLeft,
  Trophy,
  RotateCcw,
  ListChecks,
  Lightbulb,
  ShieldCheck,
  Wrench,
  BookOpen,
  CircleDot,
  Play,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Navbar } from '@/components/navbar';
import type { Lab, LabTask, LabProgressState } from '@/data/labs';
import {
  getProgress,
  startLab,
  answerTask,
  resetLab,
  getProgressPercent,
  getMaxScore,
} from '@/lib/labStore';

interface LabWorkspaceProps {
  lab: Lab;
  onBack: () => void;
  onProgressChanged: () => void;
}

type Phase = 'overview' | 'tasks' | 'complete';

const taskTypeLabels: Record<string, string> = {
  'multiple-choice': 'Multiple Choice',
  'command-select': 'Select the Command',
  'log-analysis': 'Analyze the Log',
  'code-vuln': 'Find the Vulnerability',
  'match-mitigation': 'Match the Mitigation',
};

export function LabWorkspace({
  lab,
  onBack,
  onProgressChanged,
}: LabWorkspaceProps) {
  const [phase, setPhase] = useState<Phase>('overview');
  const [progress, setProgress] = useState<LabProgressState>(() => ({
    labId: lab.id, status: 'Not Started', answeredTaskIds: [], earnedPoints: 0,
  }));
  const [progressLoading, setProgressLoading] = useState(true);
  const [currentTaskIndex, setCurrentTaskIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [showResult, setShowResult] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lastResult, setLastResult] = useState<{
    isCorrect: boolean;
    explanation: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setProgressLoading(true);
    getProgress(lab.id).then((p) => {
      if (cancelled) return;
      setProgress(p);
      if (p.status === 'Completed') setPhase('complete');
      setProgressLoading(false);
    });
    return () => { cancelled = true; };
  }, [lab.id]);

  const progressPercent = getProgressPercent(lab, progress);
  const maxScore = getMaxScore(lab);

  const answeredSet = useMemo(
    () => new Set(progress.answeredTaskIds),
    [progress.answeredTaskIds],
  );

  const currentTask: LabTask | undefined = lab.tasks[currentTaskIndex];

  const handleStart = async () => {
    const updated = await startLab(lab.id);
    setProgress(updated);
    setPhase('tasks');
    setCurrentTaskIndex(0);
    setSelectedOption(null);
    setShowResult(false);
    onProgressChanged();
  };

  const handleSelectOption = (optionId: string) => {
    if (showResult) return;
    setSelectedOption(optionId);
  };

  const handleSubmitAnswer = async () => {
    if (!currentTask || !selectedOption || submitting) return;
    setSubmitting(true);
    try {
      const { progress: newProgress, isCorrect } = await answerTask(
        lab,
        currentTask.id,
        selectedOption,
      );
      setProgress(newProgress);
      setShowResult(true);
      setLastResult({
        isCorrect,
        explanation: currentTask.explanation,
      });
      onProgressChanged();
    } finally {
      setSubmitting(false);
    }
  };

  const handleNextTask = () => {
    if (currentTaskIndex < lab.tasks.length - 1) {
      setCurrentTaskIndex(currentTaskIndex + 1);
      setSelectedOption(null);
      setShowResult(false);
      setLastResult(null);
    } else {
      setPhase('complete');
    }
  };

  const handlePrevTask = () => {
    if (currentTaskIndex > 0) {
      setCurrentTaskIndex(currentTaskIndex - 1);
      setSelectedOption(null);
      setShowResult(false);
      setLastResult(null);
    }
  };

  const handleReset = async () => {
    const fresh = await resetLab(lab.id);
    setProgress(fresh);
    setPhase('overview');
    setCurrentTaskIndex(0);
    setSelectedOption(null);
    setShowResult(false);
    setLastResult(null);
    onProgressChanged();
  };

  // ─── Overview Phase ───────────────────────────────────────────────
  if (phase === 'overview') {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Navbar />
        <div className="flex-1 pt-20 pb-10">
          <div className="container mx-auto px-6 max-w-4xl">
            <button
              onClick={onBack}
              className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors mb-6"
            >
              <ArrowLeft size={16} /> Back to Labs
            </button>

            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4 }}
              className="bg-card border border-border/50 rounded-2xl overflow-hidden"
            >
              <div className="h-2 bg-gradient-to-r from-primary to-secondary" />
              <div className="p-6 md:p-8">
                <div className="flex flex-wrap items-center gap-2 mb-4">
                  <span className="text-xs text-muted-foreground bg-muted/60 px-2.5 py-1 rounded-md font-medium">
                    {lab.category}
                  </span>
                  <span
                    className={cn(
                      'px-2.5 py-0.5 rounded-full text-xs font-semibold border',
                      lab.difficulty === 'Easy' &&
                        'bg-success/10 text-success border-success/20',
                      lab.difficulty === 'Medium' &&
                        'bg-warning/10 text-warning border-warning/20',
                      lab.difficulty === 'Hard' &&
                        'bg-destructive/10 text-destructive border-destructive/20',
                    )}
                  >
                    {lab.difficulty}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Clock size={13} /> {lab.estimatedTime}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Target size={13} /> {lab.tasks.length} tasks
                  </span>
                </div>

                <h1 className="text-2xl md:text-3xl font-bold tracking-tight mb-3">
                  {lab.title}
                </h1>
                <p className="text-muted-foreground leading-relaxed mb-6">
                  {lab.description}
                </p>

                {/* Objectives */}
                <div className="mb-6">
                  <h2 className="flex items-center gap-2 text-sm font-semibold mb-3">
                    <ShieldCheck size={16} className="text-primary" /> Learning
                    Objectives
                  </h2>
                  <ul className="space-y-2">
                    {lab.objectives.map((obj, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-2.5 text-sm text-muted-foreground"
                      >
                        <CircleDot
                          size={15}
                          className="text-primary mt-0.5 shrink-0"
                        />
                        {obj}
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Skills + Tools */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 mb-6">
                  <div>
                    <h2 className="flex items-center gap-2 text-sm font-semibold mb-3">
                      <Target size={16} className="text-secondary" /> Skills You'll
                      Practice
                    </h2>
                    <div className="flex flex-wrap gap-1.5">
                      {lab.skills.map((skill) => (
                        <span
                          key={skill}
                          className="text-xs font-mono px-2 py-1 rounded bg-primary/5 text-primary/70 border border-primary/10"
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div>
                    <h2 className="flex items-center gap-2 text-sm font-semibold mb-3">
                      <Wrench size={16} className="text-secondary" /> Tools &
                      Concepts
                    </h2>
                    <div className="flex flex-wrap gap-1.5">
                      {lab.tools.map((tool) => (
                        <span
                          key={tool}
                          className="text-xs font-mono px-2 py-1 rounded bg-secondary/5 text-secondary border border-secondary/20"
                        >
                          {tool}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Instructions */}
                <div className="mb-8">
                  <h2 className="flex items-center gap-2 text-sm font-semibold mb-3">
                    <BookOpen size={16} className="text-primary" /> Instructions
                  </h2>
                  <ol className="space-y-2">
                    {lab.instructions.map((step, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-3 text-sm text-muted-foreground"
                      >
                        <span className="flex items-center justify-center w-5 h-5 rounded-full bg-muted text-xs font-semibold text-foreground shrink-0 mt-0.5">
                          {i + 1}
                        </span>
                        {step}
                      </li>
                    ))}
                  </ol>
                </div>

                {/* Start button */}
                <button
                  onClick={handleStart}
                  className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-primary text-primary-foreground font-medium hover:bg-primary/90 hover:shadow-[0_0_24px_-5px_hsl(258_91%_66%/0.5)] transition-all"
                >
                  <Play size={18} fill="currentColor" />
                  {progress.status === 'In Progress' ? 'Continue Lab' : 'Start Lab'}
                </button>
              </div>
            </motion.div>
          </div>
        </div>
      </div>
    );
  }

  // ─── Complete Phase ───────────────────────────────────────────────
  if (phase === 'complete') {
    const earnedScore = progress.earnedPoints;
    const correctCount = lab.tasks.filter((t) =>
      answeredSet.has(t.id),
    ).length;
    const isPerfect = earnedScore === maxScore;

    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Navbar />
        <div className="flex-1 pt-20 pb-10 flex items-center justify-center px-6">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="w-full max-w-lg"
          >
            <div className="bg-card border border-border/50 rounded-2xl overflow-hidden">
              <div
                className={cn(
                  'h-2',
                  isPerfect
                    ? 'bg-gradient-to-r from-success to-secondary'
                    : 'bg-gradient-to-r from-primary to-secondary',
                )}
              />
              <div className="p-6 md:p-8 text-center">
                <div
                  className={cn(
                    'w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-5',
                    isPerfect
                      ? 'bg-success/15 border border-success/30'
                      : 'bg-primary/15 border border-primary/30',
                  )}
                >
                  <Trophy
                    size={32}
                    className={isPerfect ? 'text-success' : 'text-primary'}
                  />
                </div>

                <h1 className="text-2xl font-bold mb-2">
                  {isPerfect ? 'Perfect Score!' : 'Lab Completed!'}
                </h1>
                <p className="text-muted-foreground mb-6">
                  You've completed all {lab.tasks.length} tasks in "{lab.title}".
                </p>

                <div className="grid grid-cols-3 gap-3 mb-6">
                  <div className="bg-background/50 rounded-xl p-4">
                    <div className="text-2xl font-bold text-primary">
                      {earnedScore}
                    </div>
                    <div className="text-xs text-muted-foreground mt-1">
                      Points Earned
                    </div>
                  </div>
                  <div className="bg-background/50 rounded-xl p-4">
                    <div className="text-2xl font-bold text-secondary">
                      {maxScore}
                    </div>
                    <div className="text-xs text-muted-foreground mt-1">
                      Max Score
                    </div>
                  </div>
                  <div className="bg-background/50 rounded-xl p-4">
                    <div className="text-2xl font-bold text-success">
                      {Math.round((earnedScore / maxScore) * 100)}%
                    </div>
                    <div className="text-xs text-muted-foreground mt-1">
                      Final Score
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground mb-6">
                  <ListChecks size={15} className="text-success" />
                  {correctCount} / {lab.tasks.length} tasks completed
                </div>

                <div className="flex flex-col sm:flex-row gap-3">
                  <button
                    onClick={handleReset}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-muted border border-border/50 text-foreground font-medium text-sm hover:bg-muted/70 transition-colors"
                  >
                    <RotateCcw size={15} /> Retake Lab
                  </button>
                  <button
                    onClick={onBack}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-primary-foreground font-medium text-sm hover:bg-primary/90 transition-colors"
                  >
                    <ArrowLeft size={15} /> Back to Labs
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </div>
    );
  }

  // ─── Tasks Phase ──────────────────────────────────────────────────
  if (!currentTask) return null;

  const isLastTask = currentTaskIndex === lab.tasks.length - 1;

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />
      <div className="flex-1 pt-20 pb-10">
        <div className="container mx-auto px-6 max-w-3xl">
          {/* Top bar */}
          <div className="flex items-center justify-between mb-6">
            <button
              onClick={onBack}
              className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              <ArrowLeft size={16} /> Back to Labs
            </button>
            <span className="text-sm text-muted-foreground font-mono">
              Task {currentTaskIndex + 1} / {lab.tasks.length}
            </span>
          </div>

          {/* Progress bar */}
          <div className="mb-6">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium text-foreground">
                {lab.title}
              </span>
              <span className="text-sm text-muted-foreground font-mono">
                {progressPercent}%
              </span>
            </div>
            <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-primary to-secondary transition-all duration-500"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          {/* Task card */}
          <AnimatePresence mode="wait">
            <motion.div
              key={currentTask.id}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.3 }}
              className="bg-card border border-border/50 rounded-2xl p-6"
            >
              {/* Task type badge */}
              <div className="flex items-center gap-2 mb-4">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary bg-primary/10 border border-primary/20 px-2.5 py-1 rounded-md">
                  <Lightbulb size={12} />
                  {taskTypeLabels[currentTask.type] ?? 'Task'}
                </span>
                <span className="text-xs text-muted-foreground">
                  {currentTask.points} pts
                </span>
              </div>

              {/* Prompt */}
              <p className="text-base font-medium leading-relaxed mb-2">
                {currentTask.prompt}
              </p>

              {/* Context (code/log snippet) */}
              {currentTask.context && (
                <pre className="bg-background border border-border/50 rounded-xl p-4 mb-5 text-sm font-mono text-muted-foreground overflow-x-auto">
                  {currentTask.context}
                </pre>
              )}

              {/* Options */}
              <div className="space-y-2.5 mb-5">
                {currentTask.options.map((option) => {
                  const isSelected = selectedOption === option.id;
                  const isCorrectOption =
                    option.id === currentTask.correctOptionId;

                  let optionStyle = cn(
                    'w-full text-left px-4 py-3 rounded-xl border text-sm transition-all flex items-center gap-3',
                    'bg-background/40 border-border/50 hover:border-primary/40 hover:bg-background/70',
                  );

                  if (showResult) {
                    if (isCorrectOption) {
                      optionStyle = cn(
                        optionStyle,
                        'border-success/50 bg-success/10 text-foreground',
                      );
                    } else if (isSelected && !isCorrectOption) {
                      optionStyle = cn(
                        optionStyle,
                        'border-destructive/50 bg-destructive/10 text-foreground',
                      );
                    } else {
                      optionStyle = cn(optionStyle, 'opacity-50');
                    }
                  } else if (isSelected) {
                    optionStyle = cn(
                      optionStyle,
                      'border-primary/50 bg-primary/10 text-foreground',
                    );
                  }

                  return (
                    <button
                      key={option.id}
                      onClick={() => handleSelectOption(option.id)}
                      disabled={showResult}
                      className={optionStyle}
                    >
                      <span
                        className={cn(
                          'flex items-center justify-center w-6 h-6 rounded-full border text-xs font-bold shrink-0',
                          showResult && isCorrectOption
                            ? 'bg-success border-success text-success-foreground'
                            : showResult && isSelected && !isCorrectOption
                              ? 'bg-destructive border-destructive text-destructive-foreground'
                              : isSelected
                                ? 'bg-primary border-primary text-primary-foreground'
                                : 'border-border/60 text-muted-foreground',
                        )}
                      >
                        {option.id.toUpperCase()}
                      </span>
                      <span className="font-mono text-sm leading-snug">
                        {option.label}
                      </span>
                      {showResult && isCorrectOption && (
                        <CheckCircle2
                          size={16}
                          className="text-success ml-auto shrink-0"
                        />
                      )}
                      {showResult && isSelected && !isCorrectOption && (
                        <XCircle
                          size={16}
                          className="text-destructive ml-auto shrink-0"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Result explanation */}
              {showResult && lastResult && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className={cn(
                    'rounded-xl p-4 mb-5 border',
                    lastResult.isCorrect
                      ? 'bg-success/5 border-success/20'
                      : 'bg-destructive/5 border-destructive/20',
                  )}
                >
                  <div className="flex items-center gap-2 mb-2">
                    {lastResult.isCorrect ? (
                      <CheckCircle2 size={16} className="text-success" />
                    ) : (
                      <XCircle size={16} className="text-destructive" />
                    )}
                    <span
                      className={cn(
                        'text-sm font-semibold',
                        lastResult.isCorrect
                          ? 'text-success'
                          : 'text-destructive',
                      )}
                    >
                      {lastResult.isCorrect ? 'Correct!' : 'Incorrect'}
                    </span>
                    {lastResult.isCorrect && (
                      <span className="text-xs text-muted-foreground ml-auto">
                        +{currentTask.points} pts
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    {lastResult.explanation}
                  </p>
                </motion.div>
              )}

              {/* Action buttons */}
              <div className="flex items-center gap-3">
                <button
                  onClick={handlePrevTask}
                  disabled={currentTaskIndex === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-muted border border-border/50 text-muted-foreground text-sm font-medium hover:text-foreground hover:bg-muted/70 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft size={15} /> Prev
                </button>

                {!showResult ? (
                  <button
                    onClick={handleSubmitAnswer}
                    disabled={!selectedOption || submitting}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                  >
                    {submitting ? 'Submitting…' : 'Submit Answer'}
                  </button>
                ) : (
                  <button
                    onClick={handleNextTask}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-all"
                  >
                    {isLastTask ? (
                      <>
                        <Trophy size={15} /> Finish Lab
                      </>
                    ) : (
                      <>
                        Next Task <ChevronRight size={15} />
                      </>
                    )}
                  </button>
                )}
              </div>
            </motion.div>
          </AnimatePresence>

          {/* Task navigation dots */}
          <div className="flex items-center justify-center gap-2 mt-6">
            {lab.tasks.map((task, i) => {
              const answered = answeredSet.has(task.id);
              const isCurrent = i === currentTaskIndex;
              return (
                <button
                  key={task.id}
                  onClick={() => {
                    setCurrentTaskIndex(i);
                    setSelectedOption(null);
                    setShowResult(false);
                    setLastResult(null);
                  }}
                  className={cn(
                    'w-2.5 h-2.5 rounded-full transition-all',
                    isCurrent
                      ? 'bg-primary w-6'
                      : answered
                        ? 'bg-success'
                        : 'bg-muted hover:bg-muted/70',
                  )}
                  aria-label={`Go to task ${i + 1}`}
                />
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
