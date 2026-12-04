import { useState } from 'react';
import { fmtWhen } from '../lib/time';
import type { CaptureDraft } from '../types';
import { ConfirmDialog } from './Sheet';
import { TrashIcon } from './Icons';

// 设置：没放好的记录、偏好、数据与隐私。都是低干扰的次级入口。
export function SettingsView({
  jevEnabled,
  setJevEnabled,
  jevKey,
  setJevKey,
  jevKeyStorageError,
  drafts,
  now,
  reduceMotion,
  setReduceMotion,
  onOpenDraft,
  onDeleteDraft,
  onClearAll,
}: {
  jevEnabled: boolean;
  setJevEnabled: (v: boolean) => void;
  jevKey: string;
  setJevKey: (v: string) => void;
  jevKeyStorageError: boolean;
  drafts: CaptureDraft[];
  now: number;
  reduceMotion: boolean;
  setReduceMotion: (v: boolean) => void;
  onOpenDraft: (d: CaptureDraft) => void;
  onDeleteDraft: (d: CaptureDraft) => void;
  onClearAll: () => Promise<void>;
}) {
  const [confirmClear, setConfirmClear] = useState(false);
  return (
    <div className="settings">
      <section className="panel" aria-labelledby="s-drafts">
        <h2 id="s-drafts" className="section-title">
          没放好的记录
        </h2>
        {drafts.length === 0 ? (
          <p className="muted">没有待整理的记录</p>
        ) : (
          <ul className="draft-list">
            {drafts.map((d) => (
              <li key={d.id} className="draft-row">
                <button type="button" className="draft-main" aria-label={`继续整理：${preview(d.text)}`} onClick={() => onOpenDraft(d)}>
                  <span className="draft-text">{preview(d.text)}</span>
                  <span className="task-meta">{fmtWhen(d.createdAt, now)} 记下</span>
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`删除这条记录：${preview(d.text)}`}
                  onClick={() => onDeleteDraft(d)}
                >
                  <TrashIcon />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel" aria-labelledby="s-prefs">
        <h2 id="s-prefs" className="section-title">
          偏好
        </h2>
        <label className="switch-row">
          <input type="checkbox" checked={reduceMotion} onChange={(e) => setReduceMotion(e.target.checked)} />
          <span>减少动态效果</span>
        </label>
      </section>

      <section className="panel" aria-labelledby="s-jev">
        <h2 id="s-jev" className="section-title">可选的 Jev 判断</h2>
        <p className="muted">默认关闭。启用并在整理时主动请求后，原始输入会通过 OpenRouter 发送给 TypeSafe 的 Jev 服务；请勿发送不愿分享的敏感内容。服务方可能按其政策处理数据。</p>
        <label className="field">
          <span className="field-label">你的 OpenRouter API 密钥（保存在本机）</span>
          <input className="field-input" type="password" autoComplete="off" value={jevKey} onChange={(e) => setJevKey(e.target.value)} />
        </label>
        <label className="switch-row">
          <input type="checkbox" checked={jevEnabled} onChange={(e) => setJevEnabled(e.target.checked)} />
          <span>启用可选 Jev 判断</span>
        </label>
        {jevKeyStorageError && <p role="alert">无法保存密钥，仅本次运行可用。</p>}
        <p className="muted">密钥保存在设备的应用／浏览器存储中，并非硬件加密；清空输入可删除。每次启动后需重新启用，判断仍须自行核对。</p>
      </section>

      <section className="panel" aria-labelledby="s-data">
        <h2 id="s-data" className="section-title">
          数据与隐私
        </h2>
        <p className="muted">任务和心事保存在这台设备的浏览器里，清除站点数据后无法找回。默认不上传；使用可选 Jev 判断时，输入会发送给上述服务方。</p>
        <p className="muted">整理结果是本地规则预选；可选模型仅提供判断参考，不提取内容。请自行核对。</p>
        <button type="button" className="btn btn-ghost is-danger" onClick={() => setConfirmClear(true)}>
          清空本地资料
        </button>
      </section>

      {confirmClear && (
        <ConfirmDialog
          title="清空本地资料？"
          message="所有任务、心事和草稿都会被删除，无法找回。"
          confirmLabel="清空"
          danger
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => void onClearAll()}
        />
      )}
    </div>
  );
}

/** 没放好的记录只是未整理的原始输入，这里只给一眼前 24 字，够认出是哪一条。 */
function preview(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > 24 ? `${t.slice(0, 24)}…` : t;
}
