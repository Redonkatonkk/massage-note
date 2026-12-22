"use client";

import { useEffect, useState } from "react";
import { apiRequest, errorMessage } from "../../lib/api";
import { browserStorage } from "../../lib/browser-storage";
import { appHref } from "../../lib/demo-mode";
import { saveStoreBootHint } from "../../lib/store-boot-hint";
import type { MeResponse } from "../../lib/types";
import { Workspace } from "../app-nav";
import { useAutoDismissState } from "../use-auto-dismiss-state";
import { ProfileStores } from "./profile-stores";

type ProfileName = Pick<MeResponse, "firstName" | "lastName">;

export function ProfilePageClient() {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [rememberedStoreId, setRememberedStoreId] = useState<string | null>(null);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useAutoDismissState("");
  const [profileSaved, setProfileSaved] = useAutoDismissState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useAutoDismissState("");
  const [passwordSaved, setPasswordSaved] = useAutoDismissState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [signOutBusy, setSignOutBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void apiRequest<MeResponse>("/me")
      .then((profile) => {
        if (!active) return;
        setMe(profile);
        setFirstName(profile.firstName ?? "");
        setLastName(profile.lastName ?? "");
        const remembered = browserStorage.getItem("massage_note_store_id");
        setRememberedStoreId(remembered);
        // The store the next page will most likely open, so it can start its reads beside /me.
        saveStoreBootHint(
          profile.memberships.find(({ store }) => store.id === remembered) ??
            profile.memberships[0],
        );
      })
      .catch((caught) => {
        if (!active) return;
        if ((caught as { status?: number }).status === 401)
          window.location.replace(appHref("/login"));
        else setLoadError(errorMessage(caught));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function refreshMemberships() {
    const { memberships } = await apiRequest<MeResponse>("/me");
    setMe((profile) => profile && { ...profile, memberships });
    return memberships;
  }

  if (!me) {
    if (loading)
      return (
        <main className="center-page">
          <div className="loading-card" role="status">
            <span className="spinner" aria-hidden="true" />
            <strong>正在加载个人资料…</strong>
          </div>
        </main>
      );
    return (
      <main className="center-page">
        <section className="error-card">
          <h1>暂时无法读取个人资料</h1>
          {loadError && <p role="alert">{loadError}</p>}
          <button className="primary-action" type="button" onClick={() => window.location.reload()}>
            重新加载
          </button>
        </section>
      </main>
    );
  }

  const currentStore =
    me.memberships.find(({ store }) => store.id === rememberedStoreId) ?? me.memberships[0];
  const accountName = [me.firstName, me.lastName].filter(Boolean).join(" ");

  return (
    <Workspace
      className="app-shell manage-shell profile-shell"
      navigation={{ active: "profile", storeId: currentStore?.store.id, role: currentStore?.role }}
    >
      <header className="topbar">
        <h1>我的</h1>
        <a className="store-switcher header-link" href={appHref("/help")}>
          使用帮助
        </a>
      </header>
      <div className="profile-layout">
        <ProfileStores
          memberships={me.memberships}
          current={currentStore}
          firstName={me.firstName?.trim() ?? ""}
          onRefreshMemberships={refreshMemberships}
        />
        <section className="manage-card profile-account" aria-labelledby="profile-account-heading">
          <div className="manage-heading">
            <h2 id="profile-account-heading">个人账号</h2>
          </div>
          <div className="profile-identity" translate="no">
            {accountName && <strong>{accountName}</strong>}
            <p>{me.phoneE164}</p>
          </div>
          <form
            className="profile-account-group"
            onSubmit={(event) => {
              event.preventDefault();
              setProfileBusy(true);
              setProfileError("");
              setProfileSaved(false);
              void apiRequest<ProfileName>("/me/profile", {
                method: "PATCH",
                body: { firstName, lastName },
              })
                .then(({ firstName, lastName }) => {
                  setMe(
                    (profile) =>
                      profile && {
                        ...profile,
                        firstName,
                        lastName,
                        needsProfile: !firstName || !lastName,
                      },
                  );
                  setFirstName(firstName ?? "");
                  setLastName(lastName ?? "");
                  setProfileSaved(true);
                })
                .catch((caught) => setProfileError(errorMessage(caught)))
                .finally(() => setProfileBusy(false));
            }}
          >
            <h3>姓名</h3>
            <div className="manage-form-grid profile-name-grid">
              <label>
                名
                <input
                  autoComplete="given-name"
                  required
                  maxLength={50}
                  readOnly={profileBusy}
                  value={firstName}
                  onChange={(event) => {
                    setFirstName(event.target.value);
                    setProfileSaved(false);
                  }}
                />
              </label>
              <label>
                姓
                <input
                  autoComplete="family-name"
                  required
                  maxLength={50}
                  readOnly={profileBusy}
                  value={lastName}
                  onChange={(event) => {
                    setLastName(event.target.value);
                    setProfileSaved(false);
                  }}
                />
              </label>
            </div>
            {profileSaved && (
              <p className="success-notice" role="status">
                个人资料已保存
              </p>
            )}
            {profileError && (
              <p className="form-error" role="alert">
                {profileError}
              </p>
            )}
            <button
              className="secondary-action"
              type="submit"
              disabled={profileBusy}
              data-motion-busy={profileBusy}
            >
              {profileBusy ? "正在保存…" : "保存个人资料"}
            </button>
          </form>
          <form
            className="profile-account-group"
            onSubmit={(event) => {
              event.preventDefault();
              setPasswordError("");
              setPasswordSaved(false);
              if (newPassword !== confirmPassword) {
                setPasswordError("两次输入的新密码不一致");
                return;
              }
              setPasswordBusy(true);
              void apiRequest<Pick<MeResponse, "hasPassword">>("/me/password", {
                method: "PATCH",
                body: { ...(me.hasPassword ? { currentPassword } : {}), newPassword },
              })
                .then(({ hasPassword }) => {
                  setCurrentPassword("");
                  setNewPassword("");
                  setConfirmPassword("");
                  setMe((profile) => profile && { ...profile, hasPassword });
                  setPasswordSaved(true);
                })
                .catch((caught) => setPasswordError(errorMessage(caught)))
                .finally(() => setPasswordBusy(false));
            }}
          >
            <h3>{me.hasPassword ? "修改密码" : "首次设置密码"}</h3>
            <div className="manage-form-grid profile-password-grid">
              {me.hasPassword && (
                <label>
                  当前密码
                  <input
                    type="password"
                    autoComplete="current-password"
                    required
                    minLength={8}
                    maxLength={72}
                    readOnly={passwordBusy}
                    value={currentPassword}
                    onChange={(event) => {
                      setCurrentPassword(event.target.value);
                      setPasswordSaved(false);
                    }}
                  />
                </label>
              )}
              <label>
                新密码
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  maxLength={72}
                  readOnly={passwordBusy}
                  value={newPassword}
                  onChange={(event) => {
                    setNewPassword(event.target.value);
                    setPasswordSaved(false);
                  }}
                />
              </label>
              <label>
                再次输入新密码
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  maxLength={72}
                  readOnly={passwordBusy}
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    setPasswordSaved(false);
                  }}
                />
              </label>
            </div>
            {passwordSaved && (
              <p className="success-notice" role="status">
                密码已更新
              </p>
            )}
            {passwordError && (
              <p className="form-error" role="alert">
                {passwordError}
              </p>
            )}
            <button
              className="secondary-action"
              type="submit"
              disabled={passwordBusy}
              data-motion-busy={passwordBusy}
            >
              {passwordBusy ? "正在更新…" : me.hasPassword ? "确认修改密码" : "设置密码"}
            </button>
          </form>
          <section className="profile-account-group">
            <h3>退出账号</h3>
            <p className="field-help">
              退出后，这台设备会保留经过验证的登录状态。下次输入同一手机号码时可以直接登录，减少验证码短信。
            </p>
            <button
              className="secondary-action"
              type="button"
              disabled={signOutBusy}
              data-motion-busy={signOutBusy}
              onClick={() => {
                setSignOutBusy(true);
                void apiRequest("/auth/session", { method: "DELETE" }).finally(() =>
                  window.location.replace(appHref("/login")),
                );
              }}
            >
              {signOutBusy ? "正在退出…" : "退出"}
            </button>
          </section>
        </section>
      </div>
    </Workspace>
  );
}
