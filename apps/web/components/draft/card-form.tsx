'use client';

/** 模型卡的编辑表单：说明、输入输出样例、来源声明、适用范围、失败案例与实测设备。 */
import { useState } from 'react';
import type { CardDevice, CardExample, ModelCard } from '@/lib/types';
import { Icon } from '../icons';
import { Markdown } from '../markdown';

const MAX_EXAMPLES = 10;
const MAX_DEVICES = 20;

function MarkdownField({
  id,
  label,
  hint,
  value,
  onChange,
  maxLength,
  rows = 6,
  imageHosts,
}: {
  id: string;
  label: string;
  hint: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  rows?: number;
  imageHosts: readonly string[];
}) {
  const [preview, setPreview] = useState(false);
  return (
    <div className="field">
      <div className="row row-between">
        <label className="field-label" htmlFor={id}>
          {label}
        </label>
        <div className="segmented" role="group" aria-label={`${label}的显示方式`}>
          <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>
            编辑
          </button>
          <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>
            预览
          </button>
        </div>
      </div>
      {preview ? (
        <div className="box box-body" aria-label={`${label}预览`}>
          {value.trim() ? <Markdown source={value} imageHosts={imageHosts} /> : <p className="muted">还没有内容。</p>}
        </div>
      ) : (
        <textarea
          id={id}
          className="textarea textarea-code"
          rows={rows}
          value={value}
          maxLength={maxLength}
          onChange={(event) => onChange(event.target.value)}
          aria-describedby={`${id}-hint`}
        />
      )}
      <p className="field-hint" id={`${id}-hint`}>
        {hint} 支持 Markdown；原始 HTML 不会生效，外部图片默认不加载。
      </p>
    </div>
  );
}

export function CardForm({
  card,
  onChange,
  imageHosts,
}: {
  card: ModelCard;
  onChange: (card: ModelCard) => void;
  imageHosts: readonly string[];
}) {
  const set = <K extends keyof ModelCard>(key: K, value: ModelCard[K]) => onChange({ ...card, [key]: value });
  const setExample = (index: number, patch: Partial<CardExample>) =>
    set(
      'examples',
      card.examples.map((example, i) => (i === index ? { ...example, ...patch } : example)),
    );
  const setDevice = (index: number, patch: Partial<CardDevice>) =>
    set(
      'devices',
      card.devices.map((device, i) => (i === index ? { ...device, ...patch } : device)),
    );
  const provenance = card.provenance;
  const setProvenance = (patch: Partial<ModelCard['provenance']>) => set('provenance', { ...provenance, ...patch });

  return (
    <div className="stack stack-lg">
      <MarkdownField
        id="card-description"
        label="说明"
        hint="这个模型是什么、怎么加载和调用。"
        value={card.description}
        onChange={(value) => set('description', value)}
        maxLength={50_000}
        rows={10}
        imageHosts={imageHosts}
      />

      <fieldset className="stack">
        <legend>输入输出样例</legend>
        <p className="field-hint">给出真实的输入和模型的实际输出，帮助别人判断它适不适合自己的任务。</p>
        {card.examples.map((example, index) => (
          <div className="box box-body stack stack-sm" key={index}>
            <div className="row row-between">
              <strong className="meta">样例 {index + 1}</strong>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() =>
                  set(
                    'examples',
                    card.examples.filter((_, i) => i !== index),
                  )
                }
                aria-label={`删除样例 ${index + 1}`}
              >
                <Icon name="trash" size={14} />
                删除
              </button>
            </div>
            <div className="field-row">
              <div className="field">
                <label className="field-label" htmlFor={`example-input-${index}`}>
                  输入
                </label>
                <textarea
                  id={`example-input-${index}`}
                  className="textarea textarea-code"
                  value={example.input}
                  maxLength={4000}
                  onChange={(event) => setExample(index, { input: event.target.value })}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor={`example-output-${index}`}>
                  输出
                </label>
                <textarea
                  id={`example-output-${index}`}
                  className="textarea textarea-code"
                  value={example.output}
                  maxLength={4000}
                  onChange={(event) => setExample(index, { output: event.target.value })}
                />
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`example-note-${index}`}>
                备注 <span className="optional">（选填）</span>
              </label>
              <input
                id={`example-note-${index}`}
                className="input"
                value={example.note}
                maxLength={500}
                onChange={(event) => setExample(index, { note: event.target.value })}
              />
            </div>
          </div>
        ))}
        <div>
          <button
            type="button"
            className="btn"
            disabled={card.examples.length >= MAX_EXAMPLES}
            onClick={() => set('examples', [...card.examples, { input: '', output: '', note: '' }])}
          >
            <Icon name="plus" size={14} />
            添加样例
          </button>
        </div>
      </fieldset>

      <fieldset className="stack">
        <legend>来源声明</legend>
        <p className="field-hint">发布前必须写明这些权重从哪里来、你凭什么可以在这里公开分发。三项都要填。</p>
        <div className="field">
          <label className="field-label" htmlFor="prov-source">
            权重来源
          </label>
          <textarea
            id="prov-source"
            className="textarea"
            value={provenance.weightsSource}
            maxLength={1000}
            onChange={(event) => setProvenance({ weightsSource: event.target.value })}
            placeholder="例如：自行训练；或由某个上游模型量化、转换而来（写明上游的名称和地址）"
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="prov-base">
            基础模型
          </label>
          <input
            id="prov-base"
            className="input"
            value={provenance.baseModel}
            maxLength={300}
            onChange={(event) => setProvenance({ baseModel: event.target.value })}
            placeholder="从头训练的写「无」"
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="prov-redistribution">
            再分发依据
          </label>
          <textarea
            id="prov-redistribution"
            className="textarea"
            value={provenance.redistribution}
            maxLength={1000}
            onChange={(event) => setProvenance({ redistribution: event.target.value })}
            placeholder="例如：本人是作者；或上游采用某某许可证，允许再分发"
          />
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={provenance.redistributionConfirmed}
            onChange={(event) => setProvenance({ redistributionConfirmed: event.target.checked })}
            data-testid="confirm-redistribution"
          />
          <span>我确认上面的声明属实，并且有权在这里公开分发这些权重。</span>
        </label>
      </fieldset>

      <MarkdownField
        id="card-intended"
        label="适用范围"
        hint="适合做什么、不适合做什么。"
        value={card.intendedUse}
        onChange={(value) => set('intendedUse', value)}
        maxLength={10_000}
        imageHosts={imageHosts}
      />
      <MarkdownField
        id="card-limitations"
        label="失败案例与已知局限"
        hint="它在哪些输入上会出错，出错时是什么样子。"
        value={card.limitations}
        onChange={(value) => set('limitations', value)}
        maxLength={10_000}
        imageHosts={imageHosts}
      />

      <fieldset className="stack">
        <legend>实测设备</legend>
        <p className="field-hint">你实际跑过的设备和数据。没测过可以不填，不要估算。</p>
        {card.devices.map((device, index) => (
          <div className="box box-body stack stack-sm" key={index}>
            <div className="row row-between">
              <strong className="meta">设备 {index + 1}</strong>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() =>
                  set(
                    'devices',
                    card.devices.filter((_, i) => i !== index),
                  )
                }
                aria-label={`删除设备 ${index + 1}`}
              >
                <Icon name="trash" size={14} />
                删除
              </button>
            </div>
            <div className="field-row">
              <div className="field">
                <label className="field-label" htmlFor={`device-name-${index}`}>
                  设备型号
                </label>
                <input
                  id={`device-name-${index}`}
                  className="input"
                  value={device.device}
                  maxLength={120}
                  onChange={(event) => setDevice(index, { device: event.target.value })}
                  placeholder="例如 MacBook Air M2 16 GB"
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor={`device-runtime-${index}`}>
                  运行时与版本
                </label>
                <input
                  id={`device-runtime-${index}`}
                  className="input"
                  value={device.runtime}
                  maxLength={120}
                  onChange={(event) => setDevice(index, { runtime: event.target.value })}
                  placeholder="例如 llama.cpp b4000"
                />
              </div>
            </div>
            <div className="field-row">
              <div className="field">
                <label className="field-label" htmlFor={`device-perf-${index}`}>
                  实测速度
                </label>
                <input
                  id={`device-perf-${index}`}
                  className="input"
                  value={device.performance}
                  maxLength={160}
                  onChange={(event) => setDevice(index, { performance: event.target.value })}
                  placeholder="例如 42 tokens/s"
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor={`device-memory-${index}`}>
                  内存或显存占用
                </label>
                <input
                  id={`device-memory-${index}`}
                  className="input"
                  value={device.memory}
                  maxLength={80}
                  onChange={(event) => setDevice(index, { memory: event.target.value })}
                  placeholder="例如 1.8 GiB"
                />
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`device-notes-${index}`}>
                备注 <span className="optional">（选填）</span>
              </label>
              <input
                id={`device-notes-${index}`}
                className="input"
                value={device.notes}
                maxLength={300}
                onChange={(event) => setDevice(index, { notes: event.target.value })}
              />
            </div>
          </div>
        ))}
        <div>
          <button
            type="button"
            className="btn"
            disabled={card.devices.length >= MAX_DEVICES}
            onClick={() => set('devices', [...card.devices, { device: '', runtime: '', performance: '', memory: '', notes: '' }])}
          >
            <Icon name="plus" size={14} />
            添加设备
          </button>
        </div>
      </fieldset>
    </div>
  );
}
