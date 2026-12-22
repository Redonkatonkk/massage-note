import MNCore
import MNModels
import MNSession

/// The quiet re-read of `GET /me` behind the open pages (tech spec 4.7, 8.2). The membership a store was opened with
/// decides its tabs and which reads it makes, while the server answers by the current one: a demoted manager's full
/// reads would fail, and a promoted employee would keep the employee's pages, until the app is started again. While the
/// channel is connected the server reports a changed membership itself (`session.ended`); a check covers what it cannot
/// report:
///
/// - the open store was opened from the known list, without asking (`switchStore`);
/// - the channel was stopped (background, offline) and then had to resync, so something changed meanwhile. An
///   unchanged store answers `store.synced` and costs no request;
/// - a read every member may make was answered 403.
extension AppModel {
    /// Reads the account without a loading screen and routes it: the open store stays as it is, follows a changed role
    /// (`needsRebuild`), or is left when it is gone. A failure shows nothing, because nobody asked for the read. While
    /// a page holds the store, the check is put off like every other re-read (`holdStore`). One check runs at a time,
    /// and a louder read or a change of phase replaces it (`nextAccountGeneration()`).
    func checkAccount() {
        guard accountCheck == nil, currentContext != nil else { return }
        isAccountCheckDue = false
        guard !isStoreHeld else {
            isReloadPutOff = true
            return
        }
        let generation = accountGeneration
        let accountClient = accountClient
        accountCheck = Task {
            let answer: Result<MeResponse, AppError>
            do {
                answer = try await .success(accountClient.me())
            } catch {
                answer = .failure(AppError(error))
            }
            guard generation == accountGeneration else { return }
            accountCheck = nil
            await accountWasChecked(answer)
        }
    }

    /// `StoreContext.onAccessRefused`: the role or the membership `context` was opened with may be out of date. The
    /// account is read once for it. When that leaves the store as it was, its later refusals have another cause and ask
    /// nothing, until the channel was stopped again, the opening screen's Retry, or another store.
    func accessWasRefused(in context: StoreContext) {
        guard context === currentContext, accountCheck == nil, !isRefusalAnswered else { return }
        isRefusalAnswered = true
        checkAccount()
    }

    /// The channel of the store that stays open is stopped (background, offline).
    func channelWasStopped() {
        isAccountCheckDue = true
        isRefusalAnswered = false
    }

    /// The channel announced a change it cannot describe (`StoreChange.full`). The first one after the channel was
    /// stopped reads the account; the later ones (reconnects, the 30-second reads without a socket) do not.
    func channelDidResync() {
        guard isAccountCheckDue, wantsRealtime else { return }
        checkAccount()
    }

    /// A louder read or a change of phase makes the running check's answer stale. What it was started for stays open,
    /// in case that read fails.
    func cancelAccountCheck() {
        guard let accountCheck else { return }
        accountCheck.cancel()
        self.accountCheck = nil
        reopenAccountCheck()
    }

    private func accountWasChecked(_ answer: Result<MeResponse, AppError>) async {
        switch answer {
        case let .success(me):
            if isStoreHeld {
                isReloadPutOff = true
            } else {
                route(me, preferring: nil)
            }
        case let .failure(error):
            switch error.kind {
            case .unauthorized:
                await expireSession()
            case .upgradeRequired:
                await enterUpgradeGate()
            case .forbidden:
                // The account itself is refused; asking again would get the same answer.
                break
            default:
                reopenAccountCheck()
            }
        }
    }

    /// The question got no answer: the next resync or refusal asks again.
    func reopenAccountCheck() {
        isAccountCheckDue = true
        isRefusalAnswered = false
    }
}
