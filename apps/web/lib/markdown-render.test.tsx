/**
 * 把发布者写的 Markdown 实际渲染成 HTML 再检查：原始 HTML 不生效、危险链接不成为链接、
 * 外链图片按名单加载。判断规则本身在 markdown-policy.test.ts 里逐项测，这里测的是渲染时确实用上了它们。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from '../components/markdown';

const HOSTS = ['img.example.com', '*.cdn.example.net'];

function render(source: string, imageHosts: readonly string[] = HOSTS): string {
  return renderToStaticMarkup(<Markdown source={source} imageHosts={imageHosts} />);
}

/** 渲染结果里所有的 href 和 src。 */
function urls(html: string): string[] {
  return [...html.matchAll(/\s(?:href|src)="([^"]*)"/g)].map((match) => match[1] ?? '');
}

const EXTERNAL_LINK = 'target="_blank" rel="nofollow ugc noopener noreferrer"';

test('没有内容时什么都不渲染', () => {
  assert.equal(render(''), '');
  assert.equal(render('  \n\t\n'), '');
});

test('原始 HTML 一律丢弃：脚本、事件属性、框架、样式都不会出现在页面里', () => {
  const html = render(
    [
      '# 模型说明',
      '',
      '<script>alert(1)</script>',
      '',
      '<img src=x onerror=alert(1)>',
      '',
      '<iframe src="https://evil.example"></iframe>',
      '',
      '<style>body { display: none }</style>',
      '',
      '<div onclick="alert(1)" style="position:fixed">块级 HTML</div>',
      '',
      '<a href="javascript:alert(1)">行内 HTML 链接</a>',
      '',
      '正文里的 <b onmouseover="alert(1)">加粗</b> 和 <svg onload=alert(1)></svg> 标签。',
      '',
      '<form action="https://evil.example"><input name="password"></form>',
      '',
      '<object data="https://evil.example/x.swf"></object><embed src="https://evil.example/x.swf">',
      '',
      '<base href="https://evil.example/">',
      '',
      '<meta http-equiv="refresh" content="0;url=https://evil.example">',
      '',
      '<link rel="stylesheet" href="https://evil.example/x.css">',
    ].join('\n'),
  );
  for (const tag of ['script', 'img', 'iframe', 'style', 'div onclick', 'b ', 'svg', 'form', 'input', 'object', 'embed', 'base', 'meta', 'link', 'a ']) {
    assert.ok(!html.includes(`<${tag}`), `不应出现 <${tag}>：${html}`);
  }
  for (const marker of ['onerror', 'onclick', 'onmouseover', 'onload', 'javascript:', 'evil.example', 'position:fixed']) {
    assert.ok(!html.includes(marker), `不应出现 ${marker}：${html}`);
  }
  assert.deepEqual(urls(html), []);
  // 标签之间的文字照常显示。
  assert.ok(html.includes('加粗'), '行内 HTML 标签之间的文字保留');
  assert.ok(html.includes('<h2>模型说明</h2>'), '其余 Markdown 正常渲染');
});

test('代码块和行内代码里的 HTML 只是文字', () => {
  const html = render(['```html', '<script>alert(1)</script>', '```', '', '行内 `<img src=x onerror=alert(1)>` 代码'].join('\n'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), html);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), html);
  assert.ok(!html.includes('<script') && !html.includes('<img'), html);
});

test('链接：外部链接新窗口打开并带 nofollow、noopener；页内锚点原样；危险协议和相对路径只显示文字', () => {
  assert.equal(render('[官网](https://example.com/docs)'), `<div class="prose"><p><a href="https://example.com/docs" ${EXTERNAL_LINK}>官网</a></p></div>`);
  assert.equal(render('[联系](mailto:someone@example.com)'), `<div class="prose"><p><a href="mailto:someone@example.com" ${EXTERNAL_LINK}>联系</a></p></div>`);
  assert.equal(render('[用法](#usage)'), '<div class="prose"><p><a href="#usage">用法</a></p></div>');

  const dangerous = [
    '[点我](javascript:alert(1))',
    '[点我](JaVaScRiPt:alert(1))',
    '[点我](<javascript:alert(1)>)',
    '[点我](javascript&#58;alert(1))',
    '[点我](javascript&colon;alert(1))',
    '[点我](&#106;avascript:alert(1))',
    '[点我](java&#x09;script:alert(1))',
    '[点我](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
    '[点我](vbscript:msgbox(1))',
    '[点我](file:///etc/passwd)',
    '[点我][ref]\n\n[ref]: javascript:alert(1)',
    '[点我](//evil.example/x)',
    '[点我](/admin)',
    '[点我](../other)',
    '[点我](config.json)',
  ];
  for (const source of dangerous) {
    const html = render(source);
    assert.deepEqual(urls(html), [], `${source} → ${html}`);
    assert.ok(!html.includes('<a'), `${source} 不应渲染成链接：${html}`);
    assert.ok(html.includes('点我'), `${source} 的文字仍然显示：${html}`);
  }
});

test('自动识别的网址和邮箱也走同一套规则', () => {
  const html = render('见 <https://example.com/a> 、www.example.org/b 和 <someone@example.com>。');
  assert.deepEqual(urls(html), ['https://example.com/a', 'http://www.example.org/b', 'mailto:someone@example.com']);
  assert.equal(html.split(EXTERNAL_LINK).length - 1, 3, '三个链接都带 nofollow、noopener');
  // 尖括号里的危险协议不会被识别成链接。
  assert.deepEqual(urls(render('<javascript:alert(1)>')), []);
});

test('图片：名单里的 HTTPS 图片加载，不带来源信息；其余显示为一个链接或一段文字', () => {
  assert.equal(
    render('![结构图](https://img.example.com/arch.png)'),
    '<div class="prose"><p><img src="https://img.example.com/arch.png" alt="结构图" loading="lazy" decoding="async" referrerPolicy="no-referrer"/></p></div>',
  );
  assert.ok(render('![图](https://a.cdn.example.net/x.png)').includes('<img src="https://a.cdn.example.net/x.png"'), '通配主机的子域名可以加载');

  // 名单之外：不加载，给一个可以自己点开的链接。
  assert.equal(
    render('![结构图](https://evil.example/track.png)'),
    `<div class="prose"><p><span class="blocked-image">外部图片未加载：<a href="https://evil.example/track.png" ${EXTERNAL_LINK}>结构图</a></span></p></div>`,
  );
  assert.equal(
    render('![](https://evil.example/track.png)'),
    `<div class="prose"><p><span class="blocked-image">外部图片未加载：<a href="https://evil.example/track.png" ${EXTERNAL_LINK}>打开图片链接</a></span></p></div>`,
  );
  // 没有配置名单时，名单里的主机同样不加载。
  assert.ok(!render('![图](https://img.example.com/arch.png)', []).includes('<img'), '没有名单时不加载任何外链图片');

  const blocked = [
    '![图](http://img.example.com/a.png)',
    '![图](https://img.example.com:8443/a.png)',
    '![图](https://user:pw@img.example.com/a.png)',
    '![图](https://img.example.com.evil.example/a.png)',
    '![图](//img.example.com/a.png)',
    '![图](/images/a.png)',
    '![图](images/a.png)',
    '![图](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+)',
    '![图](javascript:alert(1))',
    '![图][ref]\n\n[ref]: https://evil.example/a.png',
  ];
  for (const source of blocked) {
    const html = render(source);
    assert.ok(!html.includes('<img'), `${source} 不应加载：${html}`);
    assert.ok(html.includes('外部图片未加载'), `${source} 应当有说明：${html}`);
    for (const url of urls(html)) assert.match(url, /^https?:\/\//, `${source} 留下的链接只能是普通网址：${html}`);
  }
  // 危险协议和相对路径连链接也不给，只留说明文字。
  for (const source of ['![图](javascript:alert(1))', '![图](data:image/png;base64,AAAA)', '![图](/images/a.png)']) {
    assert.equal(render(source), '<div class="prose"><p><span class="blocked-image">外部图片未加载：图</span></p></div>', source);
  }
});

test('标题整体降一级（页面标题已经是一级标题）；任务列表的勾选框只读', () => {
  const html = render(['# 一', '## 二', '### 三', '#### 四', '##### 五', '###### 六'].join('\n\n'));
  assert.ok(!html.includes('<h1'), html);
  assert.equal(html, '<div class="prose"><h2>一</h2>\n<h3>二</h3>\n<h4>三</h4>\n<h5>四</h5>\n<h6>五</h6>\n<h6>六</h6></div>');

  const tasks = render('- [x] 已完成\n- [ ] 未完成');
  const boxes = [...tasks.matchAll(/<input[^>]*>/g)].map((match) => match[0]);
  assert.equal(boxes.length, 2);
  for (const box of boxes) {
    assert.ok(box.includes('type="checkbox"') && box.includes('disabled') && box.includes('readOnly'), `勾选框应当只读且不可操作：${box}`);
  }
  assert.ok(boxes[0]!.includes('checked'), boxes[0]);
  assert.ok(!boxes[1]!.includes('checked'), boxes[1]);
});

test('表格、删除线等扩展语法可用，单元格里的内容同样受限', () => {
  const html = render(['| 文件 | 说明 |', '| --- | --- |', '| model.gguf | [下载](javascript:alert(1)) ~~旧版~~ |'].join('\n'));
  assert.ok(html.includes('<table>') && html.includes('<del>旧版</del>'), html);
  assert.deepEqual(urls(html), []);
});
