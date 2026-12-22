@testable import FeatureProfile
import Foundation
import MNCore
import MNModels
import MNStrings
import Testing

/// `ProfileRules` and `WebPage`: the wording and checks ported from the web's profile and store settings pages.
struct ProfileRulesTests {
    @Test func `roles read as the web names them`() {
        #expect(ProfileRules.roleName(.owner) == tr("店主"))
        #expect(ProfileRules.roleName(.manager) == tr("经理"))
        #expect(ProfileRules.roleName(.employee) == tr("员工"))
        #expect(ProfileRules.roleName(.unknown) == tr("成员"))
    }

    @Test func `the account name joins the names that are filled in`() {
        #expect(ProfileRules.accountName(firstName: "Helen", lastName: "Park") == "Helen Park")
        #expect(ProfileRules.accountName(firstName: " Helen ", lastName: nil) == "Helen")
        #expect(ProfileRules.accountName(firstName: "", lastName: "  ").isEmpty)
    }

    @Test func `passwords count UTF-16 units like the web`() {
        #expect(!ProfileRules.isValidPassword("1234567"))
        #expect(ProfileRules.isValidPassword("12345678"))
        #expect(ProfileRules.isValidPassword(String(repeating: "a", count: 72)))
        #expect(!ProfileRules.isValidPassword(String(repeating: "a", count: 73)))
        // Four emoji are 8 UTF-16 units.
        #expect(ProfileRules.isValidPassword(String(repeating: "\u{1F600}", count: 4)))
    }

    @Test func `names and reasons are cut to the length the server counts, never through a character`() {
        #expect(ProfileRules.cappedName("Helen") == "Helen")
        #expect(ProfileRules.cappedName(String(repeating: "名", count: 51)).utf16.count == 50)
        // One family emoji is 11 UTF-16 units: four fit in 50, and the fifth goes as a whole.
        let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}"
        #expect(ProfileRules.cappedName(String(repeating: family, count: 5)) == String(repeating: family, count: 4))
        #expect(ProfileRules.cappedReason(String(repeating: "\u{1F600}", count: 251)) == String(repeating: "\u{1F600}", count: 250))
    }

    @Test func `the confirmation word is DELETE in capitals`() {
        #expect(ProfileRules.confirmsAccountDeletion("DELETE"))
        #expect(ProfileRules.confirmsAccountDeletion("  DELETE\n"))
        #expect(!ProfileRules.confirmsAccountDeletion("Delete"))
        #expect(!ProfileRules.confirmsAccountDeletion(""))
    }

    @Test func `the store name must match exactly apart from surrounding spaces`() {
        #expect(ProfileRules.confirmsStoreName(" Willow Massage ", storeName: "Willow Massage"))
        #expect(!ProfileRules.confirmsStoreName("Willow  Massage", storeName: "Willow Massage"))
        #expect(!ProfileRules.confirmsStoreName("willow massage", storeName: "Willow Massage"))
    }

    @Test func `web pages hang off the site root`() throws {
        let site = try #require(URL(string: "https://massagenote.example"))
        #expect(WebPage.help.url(site: site).absoluteString == "https://massagenote.example/help")
        #expect(WebPage.privacy.url(site: site).absoluteString == "https://massagenote.example/privacy")
        #expect(
            WebPage.storeSettings(storeID: "store-1").url(site: site).absoluteString
                == "https://massagenote.example/manage?store=store-1&tab=store",
        )
    }
}
