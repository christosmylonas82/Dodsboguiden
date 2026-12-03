import { TbChevronDown, TbChevronRight, TbTrash } from 'react-icons/tb';
import type { Task, TaskStatus } from '../lib/types';
import { Avatar } from './Avatar';
import { TASK_STATUS_LABELS } from '../lib/taskStatus';
import { DUE_DATE_TEXT_CLASS, formatDueDateHuman } from '../lib/dueDateUtils';
import { formatTimestamp } from '../lib/activity';

const STATUS_SYMBOL: Record<TaskStatus, string> = {
  PENDING: '○',
  IN_PROGRESS: '●',
  DONE: '✓',
  SKIPPED: '—',
};

// The status is drawn as an outlined chip with a ▾ so it reads as something
// you can tap (the whole row opens the status dialog). A plain uppercase label
// gave no hint of that, and phones have no hover state to reveal it.
const STATUS_CHIP_CLASS: Record<TaskStatus, string> = {
  PENDING: 'border-border bg-surface text-text',
  IN_PROGRESS: 'border-primary/40 bg-primary-light text-primary-dark',
  DONE: 'border-success/40 bg-success-light text-success-dark',
  SKIPPED: 'border-border bg-surface text-muted',
};

export function TaskCard({
  task,
  description,
  completedByName,
  expanded,
  isNextStep,
  onToggleExpanded,
  onToggleComplete,
  onManage,
  onDelete,
}: {
  task: Task;
  description: string | null;
  completedByName: string | null;
  expanded: boolean;
  isNextStep?: boolean;
  onToggleExpanded: () => void;
  onToggleComplete: () => void;
  onManage: () => void;
  onDelete: () => void;
}) {
  const isDone = task.status === 'DONE';
  const isSkipped = task.status === 'SKIPPED';
  const isSettled = isDone || isSkipped;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-haspopup="dialog"
      onClick={onManage}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onManage();
      }}
      className={`flex cursor-pointer flex-col gap-1.5 border-b border-border px-1 py-3 transition focus:outline-none focus-visible:bg-primary-light last:border-0 ${
        isNextStep ? 'border-l-4 border-link bg-link/10 pl-2 hover:bg-link/15' : 'hover:bg-primary-light'
      } ${isSettled ? 'opacity-60' : ''}`}
    >
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={task.completed}
          onChange={onToggleComplete}
          onClick={(e) => e.stopPropagation()}
          className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-primary)]"
        />
        <div className="min-w-0 flex-1">
          <h3 className={`text-[15px] leading-snug font-semibold text-text ${isSkipped ? 'line-through' : ''}`}>
            {task.title}
          </h3>
          {description && (
            <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-muted">{description}</p>
          )}
        </div>
        {task.isCustom && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            aria-label="Ta bort uppgift"
            title="Ta bort"
            className="shrink-0 rounded-lg bg-transparent p-1.5 text-muted transition hover:bg-danger-light hover:text-danger"
          >
            <TbTrash size={16} />
          </button>
        )}
        <TbChevronRight aria-hidden="true" size={20} className="mt-0.5 shrink-0 text-muted" />
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pl-8 text-xs">
        {task.assignedUser && (
          <span className="inline-flex items-center gap-1.5 text-muted">
            <Avatar
              name={task.assignedUser.name}
              imageUrl={task.assignedUser.profileImageUrl ?? task.assignedUser.profilePicture}
              userId={task.assignedUser.id}
              size="sm"
            />
            {task.assignedUser.name}
          </span>
        )}
        {!isSettled && task.dueDate && (
          <span className={`font-medium ${DUE_DATE_TEXT_CLASS[task.dueDateStatus ?? 'no_date']}`}>
            {formatDueDateHuman(task.dueDate)}
          </span>
        )}
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-medium shadow-sm ${STATUS_CHIP_CLASS[task.status]}`}
        >
          <span aria-hidden="true">{STATUS_SYMBOL[task.status]}</span>
          {TASK_STATUS_LABELS[task.status]}
          <TbChevronDown aria-hidden="true" size={14} />
        </span>
      </div>

      {task.url && (
        <a
          href={task.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="pl-8 text-xs text-link hover:underline"
        >
          Läs mer hos Skatteverket
        </a>
      )}

      {task.moreInfo && (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleExpanded();
            }}
            className="block bg-transparent p-0 pl-8 text-left text-xs text-link hover:underline"
          >
            {expanded ? 'Dölj' : 'Läs mer'}
          </button>
          <div
            onClick={(e) => e.stopPropagation()}
            className={`grid pl-8 transition-[grid-template-rows] duration-[250ms] ease-in-out ${
              expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
            }`}
          >
            <div className="overflow-hidden">
              <div className="mt-1 rounded-lg bg-bg p-3 text-xs text-muted">{task.moreInfo}</div>
            </div>
          </div>
        </>
      )}

      {task.notes && <p className="pl-8 text-xs whitespace-pre-wrap text-muted">📝 {task.notes}</p>}

      {isDone && completedByName && task.completedAt && (
        <p className="pl-8 text-xs text-muted">
          Slutförd av {completedByName} den {formatTimestamp(task.completedAt)}
        </p>
      )}
    </div>
  );
}
