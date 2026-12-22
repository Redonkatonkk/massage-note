import Dependencies
@testable import FeatureProfile
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Testing

/// `PasswordEditModel`: `PATCH /me/password`; the current password only when the account has one, the new one twice
/// (tech spec 9.13).
struct PasswordEditModelTests {
    let spy = ProfileSpy()
    let toasts = ToastCenter()
    let saved = LockIsolated<[UpdatePasswordResponse]>([])

    func model(hasPassword: Bool) -> PasswordEditModel {
        let model = withDependencies(spy.install) {
            PasswordEditModel(hasPassword: hasPassword, toasts: toasts)
        }
        model.onSaved = { [saved] response in saved.withValue { $0.append(response) } }
        return model
    }

    func fill(_ model: PasswordEditModel, current: String = "old-secret", new: String = "new-secret", again: String? = nil) {
        model.currentPassword = current
        model.newPassword = new
        model.passwordAgain = again ?? new
    }

    @Test func `the title follows the password flag`() {
        #expect(model(hasPassword: true).title == tr("修改密码"))
        #expect(model(hasPassword: false).title == tr("首次设置密码"))
    }

    @Test func `a change sends the current and the new password`() async {
        let model = model(hasPassword: true)
        fill(model)
        await model.save()
        #expect(spy.passwordSaves.value == [
            .init(input: UpdatePasswordInput(currentPassword: "old-secret", newPassword: "new-secret"), key: Sample.key(0)),
        ])
        #expect(saved.value == [UpdatePasswordResponse(hasPassword: true)])
        #expect(model.currentPassword.isEmpty)
        #expect(model.newPassword.isEmpty)
        #expect(model.passwordAgain.isEmpty)
    }

    @Test func `a first password sends no current password`() async {
        let model = model(hasPassword: false)
        fill(model, current: "typed but hidden")
        await model.save()
        #expect(spy.passwordSaves.value.map(\.input) == [UpdatePasswordInput(newPassword: "new-secret")])
    }

    @Test func `the current password is required when the account has one`() async {
        let model = model(hasPassword: true)
        fill(model, current: "")
        await model.save()
        #expect(model.errorMessage(for: .currentPassword) == tr("请输入当前密码"))
        #expect(spy.passwordSaves.value.isEmpty)
    }

    @Test func `the new password must be 8 to 72 characters`() async {
        let model = model(hasPassword: false)
        fill(model, new: "short")
        await model.save()
        #expect(model.errorMessage(for: .newPassword) == tr("密码必须为 8 至 72 个字符"))

        fill(model, new: String(repeating: "x", count: 73))
        await model.save()
        #expect(model.errorMessage(for: .newPassword) == tr("密码必须为 8 至 72 个字符"))

        fill(model, new: String(repeating: "x", count: 72))
        await model.save()
        #expect(spy.passwordSaves.value.count == 1)
    }

    @Test func `the new password must be typed the same twice`() async {
        let model = model(hasPassword: true)
        fill(model, new: "new-secret", again: "new-secret!")
        await model.save()
        #expect(model.errorMessage(for: .passwordAgain) == tr("两次输入的新密码不一致"))
        #expect(spy.passwordSaves.value.isEmpty)
    }

    @Test func `the new password must differ from the current one`() async {
        let model = model(hasPassword: true)
        fill(model, current: "same-secret", new: "same-secret")
        await model.save()
        #expect(model.errorMessage(for: .newPassword) == tr("新密码不能与当前密码相同"))
        #expect(spy.passwordSaves.value.isEmpty)
    }

    @Test func `typing clears the error`() async {
        let model = model(hasPassword: true)
        fill(model, current: "")
        await model.save()
        model.currentPassword = "old-secret"
        model.edited()
        #expect(model.error == nil)
    }

    @Test func `a wrong current password shows under its field and the next try gets a new key`() async {
        spy.passwordScript.fail(AppError(kind: .validation, code: "INVALID_CURRENT_PASSWORD", message: "当前密码不正确"))
        let model = model(hasPassword: true)
        fill(model)
        await model.save()
        #expect(model.errorMessage(for: .currentPassword) == "当前密码不正确")
        #expect(saved.value.isEmpty)
        #expect(model.newPassword == "new-secret")

        await model.save()
        #expect(spy.passwordSaves.value.map(\.key) == [Sample.key(0), Sample.key(1)])
    }

    @Test func `an unconfirmed change is retried with the same key`() async {
        spy.passwordScript.fail(Sample.networkError)
        let model = model(hasPassword: true)
        fill(model)
        await model.save()
        #expect(model.errorMessage(for: .form) == tr("网络不稳定，结果未确认"))
        #expect(model.offersRetry)

        await model.save()
        #expect(spy.passwordSaves.value.map(\.key) == [Sample.key(0), Sample.key(0)])
        #expect(saved.value.count == 1)
    }

    @Test func `another refusal is a toast and keeps the form`() async {
        spy.passwordScript.fail(Sample.forbidden)
        let model = model(hasPassword: true)
        fill(model)
        await model.save()
        #expect(model.error == nil)
        #expect(toasts.current?.message == Sample.forbidden.displayMessage)
        #expect(model.currentPassword == "old-secret")
    }
}
