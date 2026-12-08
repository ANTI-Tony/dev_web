/**
 * 模型卡正文：任务、说明、输入输出样例、来源、适用范围、失败案例与已知局限。
 */
import { taskLabel } from '@/lib/format';
import type { CardDevice, ModelCard } from '@/lib/types';
import { Markdown } from './markdown';

export function CardView({
  card,
  task,
  imageHosts,
}: {
  card: ModelCard;
  task: string;
  imageHosts: readonly string[];
}) {
  const provenance = card.provenance;
  const hasProvenance = Boolean(provenance.weightsSource || provenance.baseModel || provenance.redistribution);
  return (
    <div>
      <h2 className="section-title">任务</h2>
      <p>
        <span className="badge badge-accent">{taskLabel(task)}</span>
      </p>

      {card.description.trim() ? (
        <>
          <h2 className="section-title">说明</h2>
          <Markdown source={card.description} imageHosts={imageHosts} />
        </>
      ) : null}

      <h2 className="section-title">输入输出样例</h2>
      {card.examples.length === 0 ? (
        <p className="muted">发布者没有提供样例。</p>
      ) : (
        <ol className="stack">
          {card.examples.map((example, index) => (
            <li key={index}>
              <div className="example">
                <div>
                  <div className="meta">输入</div>
                  <pre tabIndex={0}>{example.input}</pre>
                </div>
                <div>
                  <div className="meta">输出</div>
                  <pre tabIndex={0}>{example.output}</pre>
                </div>
              </div>
              {example.note ? <p className="meta">{example.note}</p> : null}
            </li>
          ))}
        </ol>
      )}

      <h2 className="section-title">来源</h2>
      {hasProvenance ? (
        <dl className="kv">
          <dt>权重来源</dt>
          <dd>{provenance.weightsSource || '未填写'}</dd>
          <dt>基础模型</dt>
          <dd>{provenance.baseModel || '未填写'}</dd>
          <dt>再分发依据</dt>
          <dd>{provenance.redistribution || '未填写'}</dd>
          <dt>发布者声明</dt>
          <dd>{provenance.redistributionConfirmed ? '已确认有权在这里公开分发这些权重' : '尚未确认'}</dd>
        </dl>
      ) : (
        <p className="muted">发布者没有填写来源。</p>
      )}

      <h2 className="section-title">适用范围</h2>
      {card.intendedUse.trim() ? (
        <Markdown source={card.intendedUse} imageHosts={imageHosts} />
      ) : (
        <p className="muted">发布者没有说明适用范围。</p>
      )}

      <h2 className="section-title">失败案例与已知局限</h2>
      {card.limitations.trim() ? (
        <Markdown source={card.limitations} imageHosts={imageHosts} />
      ) : (
        <p className="muted">发布者没有列出失败案例。</p>
      )}
    </div>
  );
}

export function DeviceList({ devices }: { devices: readonly CardDevice[] }) {
  if (devices.length === 0) return <p className="meta">发布者没有提供实测数据。</p>;
  return (
    <ul className="stack stack-sm">
      {devices.map((device, index) => (
        <li key={index} className="meta">
          <div>
            <strong>{device.device}</strong>
          </div>
          {device.runtime ? <div>运行时：{device.runtime}</div> : null}
          {device.performance ? <div>速度：{device.performance}</div> : null}
          {device.memory ? <div>内存：{device.memory}</div> : null}
          {device.notes ? <div>{device.notes}</div> : null}
        </li>
      ))}
    </ul>
  );
}
