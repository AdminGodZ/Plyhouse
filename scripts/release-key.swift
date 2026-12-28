// Signs what comes in with the key of Plyhouse's releases, and prints the signature.
//
//   release-key <file> <reason>
//
// The key was made inside this Mac's security chip and never leaves it, so nobody can copy it. Each
// signature takes a fingerprint or the Mac's password. The file only works together with this chip.
import CryptoKit
import Foundation
import LocalAuthentication

let arguments = CommandLine.arguments
do {
  let context = LAContext()
  context.localizedReason = arguments[2]
  let key = try SecureEnclave.P256.Signing.PrivateKey(
    dataRepresentation: Data(contentsOf: URL(fileURLWithPath: arguments[1])),
    authenticationContext: context)
  let signature = try key.signature(for: FileHandle.standardInput.readDataToEndOfFile())
  print(signature.derRepresentation.base64EncodedString())
} catch {
  FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
  exit(1)
}
