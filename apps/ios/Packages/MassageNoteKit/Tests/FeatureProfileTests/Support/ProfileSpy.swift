import Dependencies
@testable import FeatureProfile
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNTestSupport

/// Made-up errors and keys for the profile tests.
nonisolated enum Sample {
    static let networkError = AppError(kind: .network, code: AppError.Code.network)
    static let serverError = AppError(kind: .server, code: "INTERNAL_ERROR", message: "服务器错误")
    static let forbidden = AppError(kind: .forbidden, code: "FORBIDDEN", message: "没有权限")

    /// The key the `n`-th UUID of `.incrementing` makes (0 is the first).
    static func key(_ n: Int) -> IdempotencyKey {
        IdempotencyKey(uuid: UUID(n))
    }

    /// 409 `ACCOUNT_OWNS_STORE` with the stores the server lists (`error-account-owns-store` fixture shape).
    static func ownsStore(_ stores: [(id: String, name: String, version: Int)]) -> AppError {
        let list = stores.map { #"{"id":"\#($0.id)","name":"\#($0.name)","version":\#($0.version)}"# }
        let json = #"{"stores":[\#(list.joined(separator: ","))]}"#
        return AppError(
            kind: .conflict,
            code: "ACCOUNT_OWNS_STORE",
            message: "你还是店主，请先转移店主或删除店铺",
            latestResourceData: Data(json.utf8),
        )
    }

    static let accountChanged = AppError(kind: .conflict, code: "ACCOUNT_CHANGED", message: "账号资料已被修改，请刷新后重试")
}

/// Answers scripted per call: each queued result is used once, in order; with none left the default answers.
final nonisolated class Script<Value: Sendable>: Sendable {
    private let queue = LockIsolated<[Result<Value, AppError>]>([])

    func push(_ result: Result<Value, AppError>) {
        queue.withValue { $0.append(result) }
    }

    func fail(_ error: AppError) {
        push(.failure(error))
    }

    func next(or fallback: @autoclosure () -> Value) throws -> Value {
        let result = queue.withValue { $0.isEmpty ? nil : $0.removeFirst() }
        switch result {
        case let .success(value): return value
        case let .failure(error): throw error
        case nil: return fallback()
        }
    }
}

/// What the profile pages asked of the server and of AppFeature.
final nonisolated class ProfileSpy: Sendable {
    struct ProfileSave: Equatable, Sendable {
        var input: UpdateProfileInput
        var key: IdempotencyKey
    }

    struct PasswordSave: Equatable, Sendable {
        var input: UpdatePasswordInput
        var key: IdempotencyKey
    }

    struct StoreDeletion: Equatable, Sendable {
        var storeID: String
        var input: DeleteStoreInput
        var key: IdempotencyKey
    }

    let me = LockIsolated(SampleData.ownerMe)
    let meReads = LockIsolated(0)
    let meScript = Script<MeResponse>()

    let signOutKeys = LockIsolated<[IdempotencyKey]>([])
    let signOutScript = Script<Void>()
    let revokeKeys = LockIsolated<[IdempotencyKey]>([])
    let revokeScript = Script<Void>()
    let profileSaves = LockIsolated<[ProfileSave]>([])
    let profileScript = Script<ProfileName>()
    let passwordSaves = LockIsolated<[PasswordSave]>([])
    let passwordScript = Script<UpdatePasswordResponse>()
    let deleteKeys = LockIsolated<[IdempotencyKey]>([])
    let deleteScript = Script<DeleteAccountResponse>()
    let detailsReads = LockIsolated<[String]>([])
    let details = LockIsolated(SampleData.storeDetails)
    let detailsScript = Script<StoreDetails>()
    let storeDeletions = LockIsolated<[StoreDeletion]>([])
    let storeDeleteScript = Script<Void>()

    let signOutNotices = LockIsolated<[String?]>([])
    let switchedStores = LockIsolated<[String]>([])
    let reloads = LockIsolated(0)
    /// Every `holdStore` call, and whether releasing it answers that AppFeature put off a re-read.
    let storeHolds = LockIsolated<[Bool]>([])
    let isReloadPutOff = LockIsolated(false)

    /// Installs recording fakes for every client the pages use.
    func install(_ values: inout DependencyValues) {
        values.uuid = .incrementing
        values.apiEnvironment = APIEnvironment(
            baseURL: URL(string: "https://example.test/api/v1") ?? URL(fileURLWithPath: "/"),
            appVersion: "1.2.3",
            buildNumber: "45",
            devAuthEnabled: false,
        )
        values.accountClient.me = {
            self.meReads.withValue { $0 += 1 }
            return try self.meScript.next(or: self.me.value)
        }
        values.accountClient.signOut = { key in
            self.signOutKeys.withValue { $0.append(key) }
            try self.signOutScript.next(or: ())
        }
        values.accountClient.revokeAll = { key in
            self.revokeKeys.withValue { $0.append(key) }
            try self.revokeScript.next(or: ())
        }
        values.accountClient.updateProfile = { input, key in
            self.profileSaves.withValue { $0.append(ProfileSave(input: input, key: key)) }
            return try self.profileScript.next(or: ProfileName(firstName: input.firstName, lastName: input.lastName))
        }
        values.accountClient.updatePassword = { input, key in
            self.passwordSaves.withValue { $0.append(PasswordSave(input: input, key: key)) }
            return try self.passwordScript.next(or: UpdatePasswordResponse(hasPassword: true))
        }
        values.accountClient.deleteAccount = { key in
            self.deleteKeys.withValue { $0.append(key) }
            return try self.deleteScript.next(or: DeleteAccountResponse(deleted: true))
        }
        values.storeClient.details = { storeID in
            self.detailsReads.withValue { $0.append(storeID) }
            return try APIResponse(body: self.detailsScript.next(or: self.details.value))
        }
        values.storeClient.deleteStore = { storeID, input, key in
            self.storeDeletions.withValue { $0.append(StoreDeletion(storeID: storeID, input: input, key: key)) }
            try self.storeDeleteScript.next(or: ())
        }
    }

    /// AppFeature's actions, recorded.
    @MainActor
    var appActions: AppActions {
        AppActions(
            reloadAccount: {
                self.reloads.withValue { $0 += 1 }
                return nil
            },
            switchStore: { storeID in self.switchedStores.withValue { $0.append(storeID) } },
            signOut: { notice in self.signOutNotices.withValue { $0.append(notice) } },
            holdStore: { isHeld in
                self.storeHolds.withValue { $0.append(isHeld) }
                return !isHeld && self.isReloadPutOff.value
            },
        )
    }
}
