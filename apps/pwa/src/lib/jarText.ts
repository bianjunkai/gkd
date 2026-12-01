import { jarConditionOf, type JarCondition } from '../store';
import { fmtWhen } from '../lib/time';
import type { JarEntry, Todo } from '../types';

// 心事的条件说明：只含条件信息（可含关联任务标题），绝不含担忧原文。

export function entryConditionText(
  entry: JarEntry,
  todos: Todo[],
  now: number,
): { state: JarCondition; text: string } {
  const state = jarConditionOf(entry, todos, now);
  switch (entry.releaseType) {
    case 'NONE':
      return { state, text: '不设期限，随时可以放下' };
    case 'TIME':
      if (entry.dueAt === null) return { state, text: '没有约定时间，需要重设' };
      return {
        state,
        text: state === 'ready' ? '到了约定时间，可以放下' : `${fmtWhen(entry.dueAt, now)} 后可以放下`,
      };
    case 'TASK_DONE': {
      if (state === 'invalid') return { state, text: '关联的任务已取消，需要重设放下条件' };
      const task = todos.find((t) => t.id === entry.boundTaskId);
      return { state, text: `完成「${task?.title ?? ''}」后放下` };
    }
  }
}
