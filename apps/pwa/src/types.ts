// 归刻·认知卸载 数据对象（整体设计 §4 最小数据设计，PRD v1.2 单罐模型）
// 原则：正文只为封存与短时撤销所需；事件最小留存；提交后删除原始混合草稿副本。
// 兼容：新增字段一律可缺省读取，旧记录不改写；不改库名、主键与 store。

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
  /** 时间唤醒：null 表示未设时间（不擅自造日期） */
  wakeAt: number | null;
  /** 时间词推导出的时间标记为 estimated，由用户确认后才生效 */
  wakeEstimated: boolean;
  /** 前置任务：完成即唤醒；被取消则条件失效，不唤醒 */
  dependsOnTaskId: string | null;
  completedAt: number | null;
  revision: number;
  createdAt: number;
  /** 当下任务卡的固定截止（入队时 + 48h，不可修改）。旧记录没有此字段。 */
  deadlineAt?: number | null;
}

export type JarReleaseType = 'TIME' | 'NONE' | 'TASK_DONE';

/**
 * SEALED 封存中；RELEASING 任务完成触发的放下，撤销窗内正文尚未清理；
 * RELEASED 已放下（正文已清理）。
 */
export type JarStatus = 'SEALED' | 'RELEASING' | 'RELEASED';

/** 全局唯一密封罐里的一条心事。 */
export interface JarEntry {
  id: string;
  /** 来源草稿（请求）ID */
  draftId: string;
  /** 可清理正文：放下提交后置 null */
  text: string | null;
  /** 旧版写入的条件描述；新记录不再写入，展示由结构化条件推导 */
  summary?: string;
  releaseType: JarReleaseType;
  /** 仅 TIME：约定放下的时间 */
  dueAt: number | null;
  /** 仅 TASK_DONE：放下条件绑定的任务 ID */
  boundTaskId: string | null;
  status: JarStatus;
  revision: number;
  sealedAt: number;
  releasedAt: number | null;
  releaseReason: ReleaseReason | null;
  /** 进入 RELEASING 的时刻；撤销窗过后才清理正文 */
  pendingSince?: number | null;
  /** 罐内匿名编号（仅展示用，不含内容） */
  no?: number;
}

export type ReleaseReason = 'TASK_DONE' | 'TIME' | 'MANUAL' | 'CATCHUP';

/** CATCHUP 仅旧版到期补算写入，新代码不再产生。 */
export type ActiveReleaseReason = Exclude<ReleaseReason, 'CATCHUP'>;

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
