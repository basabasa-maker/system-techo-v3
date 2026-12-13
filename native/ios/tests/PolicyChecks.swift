import Foundation

@main enum PolicyChecks {
    static func main() {
        var checks = 0
        func check(_ value: @autoclosure () -> Bool, _ label: String) { precondition(value(), label); checks += 1 }
        let location = AppLocation(base: AppLocation.production, fixture: false)
        check(location.isApp(AppLocation.production), "app root")
        check(location.isTransfer(location.transfer), "exact transfer page")
        for raw in ["https://evil.example/system-techo-v3/native-transfer.html", "http://basabasa-maker.github.io/system-techo-v3/native-transfer.html", "https://basabasa-maker.github.io:444/system-techo-v3/native-transfer.html", "https://basabasa-maker.github.io/system-techo-v3/native-transfer.html?x=1", "https://basabasa-maker.github.io/system-techo-v3/native-transfer.html#x", "https://basabasa-maker.github.io/system-techo-v3evil/native-transfer.html", "https://username@basabasa-maker.github.io/system-techo-v3/native-transfer.html"] {
            check(!location.isTransfer(URL(string: raw)!), "transfer rejects wrong origin/path/credentials/query/fragment")
        }
        check(!location.isApp(URL(string:"https://basabasa-maker.github.io/other/")!), "app scope")
        check(!location.isApp(URL(string:"https://basabasa-maker.github.io/system-techo-v3evil/")!), "app scope component boundary")
        var components = URLComponents(string:"shortcuts://run-shortcut")!
        let payload = "{\"request_id\":\"" + String(repeating:"a",count:43) + "\",\"date\":\"2026-12-13\",\"issued_at\":1797120000000}"
        components.queryItems = [URLQueryItem(name:"name",value:"system-techo-health 2"),URLQueryItem(name:"input",value:"text"),URLQueryItem(name:"text",value:payload)]
        check(location.isAllowedShortcut(components.url!), "valid existing shortcut request")
        for modification in ["shortcuts://delete-shortcut", "shortcuts://run-shortcut/path", "shortcuts://run-shortcut#fragment", "javascript:alert(1)"] { check(!location.isAllowedShortcut(URL(string:modification)!), "invalid shortcut route") }
        components.queryItems?.append(URLQueryItem(name:"name",value:"duplicate"));check(!location.isAllowedShortcut(components.url!), "duplicate shortcut keys")
        components.queryItems?.removeLast();components.queryItems?[2].value="{\"pair_key\":\"secret\"}";check(!location.isAllowedShortcut(components.url!), "unapproved shortcut payload")
        check(AppLocation.isHealthReturn(URL(string:"basabasatecho://health-return")!), "own return route")
        check(!AppLocation.isHealthReturn(URL(string:"basabasatecho://health-return?url=https://evil.example")!), "return cannot redirect")
        #if DEBUG
        check(AppLocation(environment:["BASABASA_TEST_BASE_URL":"http://127.0.0.1:8123/fixture/"]).isFixture,"debug loopback fixture")
        check(!AppLocation(environment:["BASABASA_TEST_BASE_URL":"http://localhost:8123/fixture/"]).isFixture,"no ambiguous hostname override")
        check(!AppLocation(environment:["BASABASA_TEST_BASE_URL":"https://evil.example/"]).isFixture,"no remote override")
        #else
        check(!AppLocation(environment:["BASABASA_TEST_BASE_URL":"http://127.0.0.1:8123/fixture/"]).isFixture,"release ignores fixture override")
        #endif
        let digest = String(repeating:"a",count:64)
        let receipt:[String:Any] = ["format":"system-techo-native-import-receipt","version":1,"verified":true,"transferId":"fixture-id-123","sha256":digest,"rawFileSha256":digest]
        check(TransferReceipt.isValid(receipt,selectedFileHash:digest),"valid native receipt")
        for (key,value) in [("format","wrong" as Any),("version",true as Any),("version",1.5 as Any),("verified",1 as Any),("verified",false as Any),("transferId","" as Any),("sha256","bad" as Any),("rawFileSha256",String(repeating:"b",count:64) as Any)] {
            var invalid=receipt;invalid[key]=value;check(!TransferReceipt.isValid(invalid,selectedFileHash:digest),"reject invalid receipt field")
        }
        check(!TransferReceipt.isValid(receipt,selectedFileHash:String(repeating:"c",count:64)),"file receipt binding")
        let first = UUID(), second = UUID()
        let retained = try! StoreHistory.retaining(previous:first.uuidString,history:nil,adopting:second)
        check(retained == [first.uuidString], "previous store reference is retained")
        check(try! StoreHistory.retaining(previous:first.uuidString,history:retained,adopting:second) == retained, "history does not duplicate references")
        let full = (0..<128).map { _ in UUID().uuidString }
        do { _ = try StoreHistory.retaining(previous:first.uuidString,history:full,adopting:second); preconditionFailure("full history must not drop a reference") } catch { checks += 1 }
        do { _ = try StoreHistory.retaining(previous:first.uuidString,history:["unknown"],adopting:second); preconditionFailure("malformed history must not be overwritten") } catch { checks += 1 }
        check(location.isDownload(URL(string:"blob:https://basabasa-maker.github.io/fixture-id")!), "own blob download")
        check(!location.isDownload(URL(string:"blob:https://evil.example/fixture-id")!), "foreign blob download blocked")
        check(!location.isDownload(URL(string:"blob:null/fixture-id")!), "opaque blob download blocked")
        check(!location.isDownload(URL(string:"https://evil.example/file.png")!), "foreign HTTP download blocked")
        check(!DownloadPolicy.acceptsLength(-1), "unknown download size blocked")
        check(DownloadPolicy.acceptsLength(64*1024*1024), "64MiB download limit")
        check(!DownloadPolicy.acceptsLength(64*1024*1024+1), "oversized download blocked")
        check(DownloadPolicy.safeFilename("../folder/secret.png") == "secret.png", "download directory traversal removed")
        check(DownloadPolicy.safeFilename("folder\\secret.png") == "secret.png", "download alternate separator removed")
        let longName = DownloadPolicy.safeFilename(String(repeating:"手",count:200)+".png")
        check(longName.utf8.count <= 180 && longName.hasSuffix(".png"), "long Unicode name stays within filesystem limit with extension")
        check(location.isExternalWebDestination(URL(string:"https://script.google.com/macros/fixture")!), "user popup external HTTPS destination")
        check(!location.isExternalWebDestination(AppLocation.production), "same app popup stays WK")
        check(!location.isExternalWebDestination(URL(string:"javascript:alert(1)")!), "script popup blocked")
        check(!location.isExternalWebDestination(URL(string:"https://name:password@outside.example/")!), "embedded credentials popup blocked")
        check(location.isBrowserDestination(URL(string:"https://basabasa-maker.github.io/system-techo-v3/privacy.html")!), "own information popup can use the browser without replacing a draft")
        check(location.isBrowserDestination(URL(string:"http://outside.example/info")!), "ordinary HTTP popup destination")
        check(!location.isBrowserDestination(URL(string:"file:///private/data")!), "file popup destination blocked")
        check(!location.isBrowserDestination(URL(string:"javascript:alert(1)")!), "script popup destination blocked")
        check(!location.isBrowserDestination(URL(string:"https://name:password@outside.example/")!), "credentials popup destination blocked")
        check(location.matchesOrigin(scheme:"https",host:"basabasa-maker.github.io",port:0), "default origin port")
        check(!location.matchesOrigin(scheme:"https",host:"basabasa-maker.github.io",port:444), "different origin port")
        print("Policy checks: \(checks) passed")
    }
}
