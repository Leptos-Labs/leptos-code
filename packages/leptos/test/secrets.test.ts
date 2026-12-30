// The table of the Leptos CLI's tests (tests/cli-session/secrets.mjs).
import { expect, test } from "bun:test"
import { hide, secretsOf } from "../src/auto/secrets.js"
import { Secrets } from "../src/secrets.js"

const HIDDEN: Record<string, string> = {
  "curl -H 'Authorization: Bearer abc.DEF-123456'": "abc.DEF-123456",
  "git remote: https://me:hunter2@example.com/x": "hunter2",
  "root:$y$j9T$saltsalt$hashhashhash:19000:": "hashhashhash",
  ghp_0123456789abcdefABCDEF0123456789: "ghp_0",
  "key AKIAIOSFODNN7EXAMPLE": "AKIAIOSF",
  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl": "eyJzdWIi",
  '{"password": "a\\"b c", "x": 1}': "b c",
  "DB_PASSWORD=pass,word&x": "word",
  "psk=correct horse battery": "horse",
  "api_key: 12ab": "12ab",
  "DB_PASS=hunter2": "hunter2",
  "MYSQL_PWD=hunter2": "hunter2",
  "APP_KEY=base64:abcdefghijk": "abcdefghijk",
  "GITHUB_PAT=abcdefgh": "abcdefgh",
  "Authorization: Basic dXNlcjpwYXNzd29yZA==": "dXNlcjpw",
  "postgres://u:p@ss@host/db": "ss@",
  "mysql --password hunter2 -u me": "hunter2",
  "machine example.com login me password pw12": "pw12",
  '"auth": "dXNlcjpwYXNz"': "dXNlcjpw",
  "PresharedKey = abcdefghijk=": "abcdefghijk",
  "token=abcdefgh1234": "abcdefgh1234",
  sk_live_0123456789abcdefABCDEF: "sk_live_0",
}
const KEPT = [
  "passwd:     files sss systemd",
  "passwd:x:0:0",
  "key-mgmt=wpa-psk\nssid=home",
  "https://example.com:8080/a@b",
  "Password: \nLast login",
  "hf_transfer is on",
  "disk-scheduler-is-mq-deadline",
  "max_token: 4096",
  "unexpected token: foo",
  "the password is wrong",
  "MONKEY_HOST=localhost",
]

test.each(Object.entries(HIDDEN))("hides the secret of %p", (text, secret) => {
  expect(hide(text)).not.toContain(secret)
  expect(hide(text)).toContain("[hidden]")
})
test.each(KEPT)("leaves %p as it is", (text) => expect(hide(text)).toBe(text))
test("the variables that name a secret", () => {
  const env = {
    MONKEY_HOST: "localhost",
    KEYCLOAK_URL: "keycloak-host",
    DB_PASS: "hunter2-long",
    MYSQL_PWD: "hunter2-pwd1",
    PWD: "/home/me",
    APP_KEY: "appkey-12345",
  }
  expect(secretsOf(env)).toEqual(["hunter2-long", "hunter2-pwd1", "appkey-12345"])
})
test("only what holds a secret is changed", () => {
  Secrets.learn({ SHOP_TOKEN: "tok-0a1b2c3d4e" })
  const value = { a: ["tok-0a1b2c3d4e"], b: { c: 1, d: null }, e: new Date(0) }
  const next = Secrets.each(value, Secrets.hideKnown)
  expect(next).toEqual({ a: ["[hidden]"], b: { c: 1, d: null }, e: new Date(0) })
  expect(next.b).toBe(value.b)
  expect(Secrets.each(value.b, Secrets.hide)).toBe(value.b)
})
