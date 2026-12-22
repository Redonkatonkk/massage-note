import Dependencies
@testable import FeatureAuth
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Testing

/// `CompleteProfileModel`: `PATCH /me/profile` as a write (tech spec 7.6), then `reloadAccount`.
struct CompleteProfileModelTests {
    let saves = LockIsolated<[Save]>([])
    let results = LockIsolated<[Result<ProfileName, AppError>]>([])
    let reloads = LockIsolated(0)

    nonisolated struct Save: Equatable, Sendable {
        var input: UpdateProfileInput
        var key: IdempotencyKey
    }

    static let me = MeResponse(
        id: "70000000-0000-4000-8000-000000000001",
        phoneE164: "+12025550123",
        firstName: "Mei",
        status: "ACTIVE",
        needsProfile: true,
        hasPassword: true,
    )

    func model(me: MeResponse = Self.me) -> CompleteProfileModel {
        let model = withDependencies {
            $0.uuid = .incrementing
            $0.accountClient.updateProfile = { [saves, results] input, key in
                saves.withValue { $0.append(Save(input: input, key: key)) }
                let next = results.withValue { $0.isEmpty ? nil : $0.removeFirst() }
                switch next {
                case let .failure(error): throw error
                case let .success(name): return name
                case nil: return ProfileName(firstName: input.firstName, lastName: input.lastName)
                }
            }
        } operation: {
            CompleteProfileModel(me: me)
        }
        model.appActions = AppActions(
            reloadAccount: { [reloads] in
                reloads.withValue { $0 += 1 }
                return nil
            },
            switchStore: { _ in },
            signOut: { _ in },
        )
        return model
    }

    @Test func `the names start from the account`() {
        let model = model()
        #expect(model.firstName == "Mei")
        #expect(model.lastName.isEmpty)
    }

    @Test func `both names are required before anything is sent`() async {
        let model = model()
        await model.save()
        #expect(model.errorMessage(for: .lastName) == tr("请填写完整姓名"))

        model.firstName = "  "
        model.lastName = "Lin"
        await model.save()
        #expect(model.errorMessage(for: .firstName) == tr("请填写完整姓名"))
        #expect(saves.value.isEmpty)
    }

    @Test func `a saved name is trimmed and reloads the account`() async {
        let model = model()
        model.firstName = " Mei "
        model.lastName = "Lin "

        await model.save()

        #expect(saves.value.map(\.input) == [UpdateProfileInput(firstName: "Mei", lastName: "Lin")])
        #expect(reloads.value == 1)
        #expect(model.error == nil)
        #expect(!model.isSaving)
    }

    @Test func `a refused save keeps the form, shows the error under the named field and resubmits with a new key`() async {
        let model = model()
        model.lastName = "Lin"
        results.setValue([.failure(AppError(
            kind: .validation,
            code: "VALIDATION_FAILED",
            message: "请求内容不正确",
            fieldErrors: ["lastName": ["姓名不能为空"]],
        ))])

        await model.save()
        #expect(model.errorMessage(for: .lastName) == "请求内容不正确")
        #expect(model.lastName == "Lin")
        #expect(reloads.value == 0)

        await model.save()
        #expect(saves.value.count == 2)
        #expect(saves.value[0].key != saves.value[1].key)
        #expect(reloads.value == 1)
    }

    @Test func `an unconfirmed save offers a retry with the same key`() async {
        let model = model()
        model.lastName = "Lin"
        results.setValue([.failure(AppError(kind: .network, code: AppError.Code.network))])

        await model.save()
        #expect(model.isUncertain)
        #expect(model.errorMessage(for: .form) == tr("网络不稳定，结果未确认"))
        #expect(reloads.value == 0)

        await model.save()
        #expect(saves.value.count == 2)
        #expect(saves.value[0].key == saves.value[1].key)
        #expect(!model.isUncertain)
        #expect(reloads.value == 1)
    }

    @Test func `a save after a successful one is a new write with a new key`() async {
        let model = model()
        model.lastName = "Lin"
        await model.save()

        model.lastName = "Wu"
        await model.save()

        #expect(saves.value.count == 2)
        #expect(saves.value[0].key != saves.value[1].key)
        #expect(reloads.value == 2)
    }

    @Test func `the button offers a retry only while the names are the unconfirmed ones`() async {
        let model = model()
        model.lastName = "Lin"
        #expect(!model.offersRetry)
        results.setValue([.failure(AppError(kind: .network, code: AppError.Code.network))])
        await model.save()
        #expect(model.offersRetry)

        model.lastName = "Lin "
        model.edited(.lastName)
        #expect(model.offersRetry)

        model.lastName = "Wu"
        model.edited(.lastName)
        #expect(!model.offersRetry)
        #expect(model.isUncertain)
        #expect(model.errorMessage(for: .form) == tr("网络不稳定，结果未确认"))
    }

    @Test func `a name changed after an unconfirmed save is sent with a new key`() async {
        let model = model()
        model.lastName = "Lin"
        results.setValue([.failure(AppError(kind: .server, code: "INTERNAL_ERROR", message: "系统暂时出现问题"))])
        await model.save()
        #expect(model.isUncertain)

        model.lastName = "Wu"
        model.edited(.lastName)
        await model.save()

        #expect(saves.value.map(\.input.lastName) == ["Lin", "Wu"])
        #expect(saves.value[0].key != saves.value[1].key)
    }
}
