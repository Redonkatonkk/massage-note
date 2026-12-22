import Dependencies
@testable import FeatureProfile
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Testing

/// `NameEditModel`: `PATCH /me/profile` with both names trimmed, as a write (tech spec 7.6).
struct NameEditModelTests {
    let spy = ProfileSpy()
    let toasts = ToastCenter()
    let saved = LockIsolated<[ProfileName]>([])

    func model(firstName: String? = "Helen", lastName: String? = "Park") -> NameEditModel {
        let model = withDependencies(spy.install) {
            NameEditModel(firstName: firstName, lastName: lastName, toasts: toasts)
        }
        model.onSaved = { [saved] name in saved.withValue { $0.append(name) } }
        return model
    }

    @Test func `the names start from the account`() {
        let model = model(firstName: "Mei", lastName: nil)
        #expect(model.firstName == "Mei")
        #expect(model.lastName.isEmpty)
    }

    @Test func `both names are required before anything is sent`() async {
        let model = model(lastName: nil)
        await model.save()
        #expect(model.errorMessage(for: .lastName) == tr("请填写完整姓名"))

        model.firstName = "   "
        model.lastName = "Park"
        await model.save()
        #expect(model.errorMessage(for: .firstName) == tr("请填写完整姓名"))
        #expect(spy.profileSaves.value.isEmpty)
    }

    @Test func `the body carries both names trimmed`() async {
        let model = model()
        model.firstName = " Helen "
        model.lastName = "Kim  "
        await model.save()
        #expect(spy.profileSaves.value == [.init(input: UpdateProfileInput(firstName: "Helen", lastName: "Kim"), key: Sample.key(0))])
        #expect(saved.value == [ProfileName(firstName: "Helen", lastName: "Kim")])
        #expect(model.error == nil)
    }

    @Test func `a name is capped at 50 characters as typed`() {
        let model = model()
        model.firstName = String(repeating: "a", count: 55)
        model.edited(.firstName)
        #expect(model.firstName.count == 50)
    }

    @Test func `an unconfirmed save is retried with the same key`() async {
        spy.profileScript.fail(Sample.networkError)
        let model = model()
        await model.save()
        #expect(model.errorMessage(for: .form) == tr("网络不稳定，结果未确认"))
        #expect(model.offersRetry)
        #expect(saved.value.isEmpty)

        await model.save()
        #expect(spy.profileSaves.value.map(\.key) == [Sample.key(0), Sample.key(0)])
        #expect(saved.value.count == 1)
    }

    @Test func `changing the names after an unconfirmed save sends them with a new key`() async {
        spy.profileScript.fail(Sample.networkError)
        let model = model()
        await model.save()
        model.lastName = "Kim"
        model.edited(.lastName)
        #expect(!model.offersRetry)
        #expect(model.errorMessage(for: .form) != nil)

        await model.save()
        #expect(spy.profileSaves.value.map(\.key) == [Sample.key(0), Sample.key(1)])
    }

    @Test func `a refused name shows under its field and keeps the form`() async {
        spy.profileScript.fail(AppError(
            kind: .validation,
            code: "VALIDATION_FAILED",
            message: "姓名不能为空",
            fieldErrors: ["lastName": ["姓名不能为空"]],
        ))
        let model = model()
        await model.save()
        #expect(model.errorMessage(for: .lastName) != nil)
        #expect(model.lastName == "Park")
        #expect(saved.value.isEmpty)

        model.edited(.lastName)
        #expect(model.error == nil)
        await model.save()
        #expect(spy.profileSaves.value.map(\.key) == [Sample.key(0), Sample.key(1)])
    }

    @Test func `another refusal is a toast`() async {
        spy.profileScript.fail(Sample.forbidden)
        let model = model()
        await model.save()
        #expect(model.error == nil)
        #expect(toasts.current?.message == Sample.forbidden.displayMessage)
        #expect(toasts.current?.style == .error)
    }
}
