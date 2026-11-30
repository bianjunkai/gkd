// 归刻·认知卸载 数据对象（整体设计 §4 最小数据设计）
// 原则：正文只为封存与短时撤销所需；事件最小留存；提交后删除原始混合草稿副本。

export type DraftStatus = 'DRAFT' | 'PROPOSED' | 'COMMITTED';

/** 本地草稿：仅为保存、重试及短时撤销；成功后不保留整段副本。 */
export interface CaptureDraft {
  /** 稳定请求 ID，同时作为幂等键 */
  id: string;
  /** 临时正文（提交成功即随草稿删除） */
  text: string;
  status: DraftStatus;
  createdAt: number;
}

export type TodoStatus = 'ACTIVE' | 'DORMANT' | 'DONE' | 'CANCELLED';

export interface Todo {
  id: string;
  /** 只保留能执行的简洁标题；不把担忧复制到任务备注 */
  title: string;
  status: TodoStatus;
  /** 时间触发：null 表示未设时间（不擅自造日期） */
  wakeAt: number | null;
  /** 时间词推导出的时间标记为 estimated，由用户确认后才生效 */
  wakeEstimated: boolean;
  /** 切片 B 启用；切片 A 恒为 null */
  dependsOnTaskId: string | null;
  completedAt: number | null;
  revision: number;
  createdAt: number;
}

export type JarReleaseType = 'TIME' | 'NONE';
export type JarStatus = 'SEALED' | 'RELEASED';

export interface SealedJar {
  id: string;
  /** 来源草稿（请求）ID，用于入罐撤销恢复 */
  draftId: string;
  /** 可清理正文：释放（结算）时置 null */
  text: string | null;
  /** 不含原文的管理用条件描述 */
  summary: string;
  releaseType: JarReleaseType;
  dueAt: number | null;
  /** 切片 B 启用；切片 A 恒为 null */
  boundTaskId: string | null;
  status: JarStatus;
  revision: number;
  sealedAt: number;
  releasedAt: number | null;
  releaseReason: ReleaseReason | null;
}

export type ReleaseReason = 'TASK_DONE' | 'TIME' | 'MANUAL' | 'CATCHUP';

/** 最小反馈事件：仅用于一次反馈和故障恢复；不含正文或可恢复正文的字段。 */
export interface ReleaseEvent {
  id: string;
  type: string;
  targetId: string;
  /** 去重键：type + targetId + triggerRevision */
  triggerRevision: number;
  reasonCode: ReleaseReason;
  handleAt: number;
  consumedAt: number | null;
}

/** 幂等提交索引（无内容元数据）：相同请求不重建 Todo 或重复封存。 */
export interface CommitRecord {
  id: string; // requestId
  todoIds: string[];
  jarIds: string[];
  at: number;
}
