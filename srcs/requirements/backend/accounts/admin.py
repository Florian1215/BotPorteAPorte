from django.contrib import admin, messages

from .models import Circonscription, LoginCode, Organization, TemporaryAccess, User, VoterList


@admin.register(VoterList)
class VoterListAdmin(admin.ModelAdmin):
    list_display = ["name", "country_code", "list_date", "imported_filename", "imported_at", "created_at"]
    search_fields = ["name"]


@admin.register(Circonscription)
class CirconscriptionAdmin(admin.ModelAdmin):
    list_display = ["number", "name", "countries", "created_at"]


@admin.register(Organization)
class OrganizationAdmin(admin.ModelAdmin):
    list_display = ["name", "code", "city", "circonscription", "voter_list", "radius_km", "created_at"]
    list_filter = ["circonscription"]
    search_fields = ["name", "code"]
    prepopulated_fields = {"code": ["name"]}


@admin.register(User)
class UserAdmin(admin.ModelAdmin):
    """No passwords: everyone logs in with a code sent by email."""

    list_display = ["email", "first_name", "last_name", "organization", "role", "is_approved", "is_staff", "last_login"]
    list_filter = ["is_approved", "role", "organization", "is_staff", "is_active"]
    search_fields = ["email", "first_name", "last_name", "telegram_id"]
    ordering = ["email"]
    readonly_fields = ["last_login", "date_joined", "confidentiality_accepted_at"]
    filter_horizontal = ["groups", "user_permissions"]
    fieldsets = [
        (None, {"fields": ["email", "first_name", "last_name"]}),
        ("Porte-à-porte", {"fields": ["organization", "role", "is_approved", "telegram_id"]}),
        ("Accès", {"fields": ["is_active", "is_staff", "is_superuser", "groups", "user_permissions"]}),
        ("Dates", {"fields": ["last_login", "date_joined", "confidentiality_accepted_at"]}),
    ]
    actions = ["approve"]

    def save_model(self, request, obj, form, change):
        if not obj.password:
            obj.set_unusable_password()
        previous_id = form.initial.get("telegram_id") if change else None
        super().save_model(request, obj, form, change)
        if "telegram_id" in form.changed_data:
            n = obj.link_telegram_visits(previous_id)
            if obj.telegram_id is not None:
                self.message_user(request, f"{n} porte(s) faite(s) avec le bot Telegram attribuée(s) à {obj}.")

    @admin.action(description="Valider les comptes sélectionnés")
    def approve(self, request, queryset):
        updated = queryset.update(is_approved=True)
        self.message_user(request, f"{updated} compte(s) validé(s).", messages.SUCCESS)


@admin.register(LoginCode)
class LoginCodeAdmin(admin.ModelAdmin):
    list_display = ["email", "organization", "created_at", "expires_at", "used_at", "attempts"]
    search_fields = ["email"]
    readonly_fields = [f.name for f in LoginCode._meta.fields]

    def has_add_permission(self, request):
        return False


@admin.register(TemporaryAccess)
class TemporaryAccessAdmin(admin.ModelAdmin):
    list_display = ["user", "place", "radius_km", "voter_list", "starts_on", "ends_on", "created_by"]
    list_select_related = ["user", "voter_list", "created_by"]
    search_fields = ["user__email", "user__first_name", "user__last_name", "place"]
    raw_id_fields = ["user", "created_by"]
