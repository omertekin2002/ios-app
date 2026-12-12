require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'VadeNative'
  s.version        = package['version']
  s.summary        = 'Native iOS engine for Vade'
  s.description    = package['description']
  s.license        = package['license']
  s.author         = package['author']
  s.homepage       = package['homepage']
  s.platforms      = {
    :ios => '16.4'
  }
  # The same language mode as Expo's own SDK 58 modules (expo-localization, expo-status-bar…):
  # Swift 5 mode, so Xcode 26's Swift 6.2 compiler does not apply Swift 6 data-race checking.
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/omertekin2002/ios-app.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # Local notifications for the alerts' "Notify me" switch (VadeNotifications.swift).
  s.frameworks = 'UserNotifications'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
