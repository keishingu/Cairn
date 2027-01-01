import { describe, expect, it, vi } from 'vitest'
import { LEGACY_SESSION_DEADLINE } from '@/lib/supabase/session-cookie'
import { injectLoggedInHomeRedirect, injectPublicPageHeadScripts } from './head-scripts'

const HTML = '<html><head><title>x</title></head><body></body></html>'
const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv

describe('injectPublicPageHeadScripts', () => {
  it('計測の環境変数が無ければ HTML をそのまま返す', () => {
    expect(injectPublicPageHeadScripts(HTML, env({}))).toBe(HTML)
  })

  it('Google 広告の ID があれば gtag.js と config を head の末尾に入れる', () => {
    const html = injectPublicPageHeadScripts(HTML, env({ LP_GOOGLE_ADS_TAG_ID: 'AW-787755212' }))
    const head = html.slice(0, html.indexOf('</head>'))

    expect(head).toContain('<script async src="https://www.googletagmanager.com/gtag/js?id=AW-787755212"></script>')
    expect(head).toContain("gtag('js',new Date());gtag('config','AW-787755212');")
    expect(html).not.toContain('gtm.js')
  })

  it('Google 広告の ID が AW- と数字でなければ例外にする', () => {
    expect(() =>
      injectPublicPageHeadScripts(HTML, env({ LP_GOOGLE_ADS_TAG_ID: "AW-1');alert(1);//" })),
    ).toThrow('LP_GOOGLE_ADS_TAG_ID の形式が不正です')
  })

  it('PostHog と Google 広告の両方があれば両方入れる', () => {
    const html = injectPublicPageHeadScripts(
      HTML,
      env({ NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_x', LP_GOOGLE_ADS_TAG_ID: 'AW-1' }),
    )

    expect(html).toContain('window.__CAIRN_LP_POSTHOG__={"token":"phc_x","host":"https://us.i.posthog.com"};')
    expect(html).toContain('gtag/js?id=AW-1')
  })

  it.each([
    ['新しいセッション', '__Host-cairn-auth-token.0=chunk', LEGACY_SESSION_DEADLINE, true],
    ['期限前の旧セッション', 'a=1; sb-abc-auth-token=eyJ', LEGACY_SESSION_DEADLINE - 1, true],
    ['分割された旧セッション', 'sb-abc-auth-token.0=chunk', LEGACY_SESSION_DEADLINE - 1, true],
    ['期限後の旧セッション', 'sb-abc-auth-token=eyJ', LEGACY_SESSION_DEADLINE, false],
    ['新しい code verifier', '__Host-cairn-auth-token-code-verifier=x', LEGACY_SESSION_DEADLINE - 1, false],
    ['旧名の code verifier', 'sb-abc-auth-token-code-verifier=xyz', LEGACY_SESSION_DEADLINE - 1, false],
    ['Cookie なし', '', LEGACY_SESSION_DEADLINE - 1, false],
  ])('ホームからアプリへ戻すのはセッション Cookie があるときだけ: %s', (_label, cookie, now, redirects) => {
    const html = injectLoggedInHomeRedirect(HTML)
    const script = /<script>(.*)<\/script>\n<\/head>/.exec(html)?.[1]
    const replace = vi.fn()
    new Function('document', 'location', 'Date', script!)({ cookie }, { replace }, { now: () => now })
    expect(replace.mock.calls).toEqual(redirects ? [['/chats']] : [])
  })

  it('head が無い HTML では計測を入れられないため例外にする', () => {
    expect(() =>
      injectPublicPageHeadScripts('<p>x</p>', env({ LP_GOOGLE_ADS_TAG_ID: 'AW-1' })),
    ).toThrow('</head>')
  })
})
