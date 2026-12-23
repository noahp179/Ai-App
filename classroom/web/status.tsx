// How far along something is, shown the same way everywhere: always an icon and a word, never colour alone.
import type { ReactNode } from 'react';
import { Circle, CircleCheck, CircleDot, TriangleAlert, UserRoundX, type LucideIcon } from 'lucide-react';
import type { ProjectGroupView } from '../shared';

export type TaskState = ProjectGroupView['tasks'][number]['status'];

export const today = () => new Date().toLocaleDateString('en-CA');
export const day = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
/** A date with no time, such as a group task's. */
export const taskDay = (d: string) => (d === today() ? 'Today' : day(new Date(`${d}T12:00:00`)));
/** For something late the weekday no longer helps. */
export const lateDay = (d: string) => new Date(d.length > 10 ? d : `${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
export const isOverdue = (t: { status: TaskState; dueOn: string | null }) => t.status !== 'done' && !!t.dueOn && t.dueOn < today();

export const TASK_STATUS: Record<TaskState, { label: string; icon: LucideIcon }> = {
  todo: { label: 'To do', icon: Circle },
  doing: { label: 'Doing', icon: CircleDot },
  done: { label: 'Done', icon: CircleCheck },
};

export function State({ tone, icon: Icon, children }: { tone: TaskState; icon: LucideIcon; children: ReactNode }) {
  return (
    <span className={`state ${tone}`}>
      <Icon size={18} aria-hidden /> {children}
    </span>
  );
}

export const TaskStatus = ({ status }: { status: TaskState }) => (
  <State tone={status} icon={TASK_STATUS[status].icon}>
    {TASK_STATUS[status].label}
  </State>
);

/** Something late. */
export const Flag = ({ children }: { children: ReactNode }) => (
  <span className="flag">
    <TriangleAlert size={18} aria-hidden /> <span>{children}</span>
  </span>
);
/** Something nobody has taken on. */
export const Untaken = ({ children }: { children: ReactNode }) => (
  <span className="flag untaken">
    <UserRoundX size={18} aria-hidden /> <span>{children}</span>
  </span>
);
