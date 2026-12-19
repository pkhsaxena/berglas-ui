package server

import (
	"fmt"
	"regexp"
)

// grantRole is the predefined role to ask for when Google refuses a
// permission, and where it is granted.
type grantRole struct {
	role  string // e.g. roles/storage.objectViewer
	title string // its name in the console, e.g. Storage Object Viewer
	on    string // where to grant it when Google's message names no resource
}

// roleFor holds the smallest predefined role that includes each permission the
// core can be refused, checked against Google's role reference pages
// (cloud.google.com/iam/docs/roles-permissions/{storage,cloudkms,secretmanager}).
// Legacy, beta and service-agent roles are left out.
var roleFor = map[string]grantRole{
	// Cloud Storage: listing, reading, writing and deleting secrets
	"storage.objects.list":   {"roles/storage.objectViewer", "Storage Object Viewer", "the bucket"},
	"storage.objects.get":    {"roles/storage.objectViewer", "Storage Object Viewer", "the bucket"},
	"storage.objects.create": {"roles/storage.objectUser", "Storage Object User", "the bucket"},
	"storage.objects.update": {"roles/storage.objectUser", "Storage Object User", "the bucket"},
	"storage.objects.delete": {"roles/storage.objectUser", "Storage Object User", "the bucket"},
	// Cloud Storage: who can read a secret (grant, revoke, and the copy on update)
	"storage.objects.getIamPolicy": {"roles/storage.objectAdmin", "Storage Object Admin", "the bucket"},
	"storage.objects.setIamPolicy": {"roles/storage.objectAdmin", "Storage Object Admin", "the bucket"},
	"storage.buckets.getIamPolicy": {"roles/storage.admin", "Storage Admin", "the bucket"},
	"storage.buckets.setIamPolicy": {"roles/storage.admin", "Storage Admin", "the bucket"},
	// Cloud KMS: the key berglas encrypts Storage secrets with
	"cloudkms.cryptoKeyVersions.useToDecrypt": {"roles/cloudkms.cryptoKeyDecrypter", "Cloud KMS CryptoKey Decrypter", "the KMS key"},
	"cloudkms.cryptoKeyVersions.useToEncrypt": {"roles/cloudkms.cryptoKeyEncrypter", "Cloud KMS CryptoKey Encrypter", "the KMS key"},
	"cloudkms.cryptoKeys.get":                 {"roles/cloudkms.viewer", "Cloud KMS Viewer", "the KMS key"},
	"cloudkms.cryptoKeys.getIamPolicy":        {"roles/cloudkms.viewer", "Cloud KMS Viewer", "the KMS key"},
	"cloudkms.cryptoKeys.setIamPolicy":        {"roles/cloudkms.admin", "Cloud KMS Admin", "the KMS key"},
	// Secret Manager. Its Editor role can't read values: that is Secret Accessor.
	"secretmanager.versions.access":      {"roles/secretmanager.secretAccessor", "Secret Manager Secret Accessor", "the secret"},
	"secretmanager.secrets.list":         {"roles/secretmanager.viewer", "Secret Manager Viewer", "the project"},
	"secretmanager.secrets.get":          {"roles/secretmanager.viewer", "Secret Manager Viewer", "the secret"},
	"secretmanager.versions.list":        {"roles/secretmanager.viewer", "Secret Manager Viewer", "the secret"},
	"secretmanager.versions.get":         {"roles/secretmanager.viewer", "Secret Manager Viewer", "the secret"},
	"secretmanager.secrets.getIamPolicy": {"roles/secretmanager.viewer", "Secret Manager Viewer", "the secret"},
	"secretmanager.versions.add":         {"roles/secretmanager.secretVersionAdder", "Secret Manager Secret Version Adder", "the secret"},
	"secretmanager.secrets.create":       {"roles/secretmanager.editor", "Secret Manager Editor", "the project"},
	"secretmanager.secrets.update":       {"roles/secretmanager.editor", "Secret Manager Editor", "the secret"},
	"secretmanager.secrets.delete":       {"roles/secretmanager.editor", "Secret Manager Editor", "the secret"},
	"secretmanager.secrets.setIamPolicy": {"roles/secretmanager.admin", "Secret Manager Admin", "the secret"},
}

// Google names the refused permission in one of two ways:
//
//	Permission 'cloudkms.cryptoKeyVersions.useToDecrypt' denied on resource 'projects/…/cryptoKeys/k' (or it may not exist).
//	me@example.com does not have storage.objects.get access to the Google Cloud Storage object.
var (
	deniedPermission = regexp.MustCompile(`Permission '([a-z]+\.[A-Za-z]+\.[A-Za-z]+)' denied(?: (?:on|for) resource '([^']+)')?`)
	doesNotHave      = regexp.MustCompile(`does not have ([a-z]+\.[A-Za-z]+\.[A-Za-z]+) access`)
)

// permissionHint names the role to ask for when a permission-denied error
// from Google names a permission roleFor knows, and where to grant it; ""
// otherwise, so an unknown error keeps just Google's message.
func permissionHint(msg string) string {
	perm, resource := "", ""
	if m := deniedPermission.FindStringSubmatch(msg); m != nil {
		perm, resource = m[1], m[2]
	} else if m := doesNotHave.FindStringSubmatch(msg); m != nil {
		perm = m[1]
	}
	r, ok := roleFor[perm]
	if !ok {
		return ""
	}
	on := r.on
	if resource != "" {
		on = resource
	}
	return fmt.Sprintf("You need %s (%s) on %s for %s. A role granted in the last few minutes may not apply yet.", r.title, r.role, on, perm)
}
