pluginManagement {
    repositories {
        // repo.maven.apache.org is unreliable on this network/VPN; repo1 is the
        // same Maven Central content on a working endpoint.
        maven { url = uri("https://repo1.maven.org/maven2") }
        google()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        maven { url = uri("https://repo1.maven.org/maven2") }
    }
}

rootProject.name = "BreezeMusic"
include(":app")
