export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      agent_jobs: {
        Row: {
          conversation_id: string | null
          created_at: string
          engine: string | null
          error: string | null
          finished_at: string | null
          id: string
          kind: string
          message_id: string | null
          payload: Json
          requested_by_device_id: string | null
          result: Json | null
          signature: string | null
          started_at: string | null
          status: string
          user_id: string
        }
        Insert: {
          conversation_id?: string | null
          created_at?: string
          engine?: string | null
          error?: string | null
          finished_at?: string | null
          id?: string
          kind?: string
          message_id?: string | null
          payload?: Json
          requested_by_device_id?: string | null
          result?: Json | null
          signature?: string | null
          started_at?: string | null
          status?: string
          user_id: string
        }
        Update: {
          conversation_id?: string | null
          created_at?: string
          engine?: string | null
          error?: string | null
          finished_at?: string | null
          id?: string
          kind?: string
          message_id?: string | null
          payload?: Json
          requested_by_device_id?: string | null
          result?: Json | null
          signature?: string | null
          started_at?: string | null
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_jobs_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_jobs_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_jobs_requested_by_device_id_fkey"
            columns: ["requested_by_device_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_profiles: {
        Row: {
          image_url: string | null
          name: string
          preset_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          image_url?: string | null
          name?: string
          preset_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          image_url?: string | null
          name?: string
          preset_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      agui_event_blobs: {
        Row: {
          created_at: string
          event: Json
          id: string
          run_id: string
          seq: number | null
          user_id: string
        }
        Insert: {
          created_at?: string
          event: Json
          id?: string
          run_id: string
          seq?: number | null
          user_id: string
        }
        Update: {
          created_at?: string
          event?: Json
          id?: string
          run_id?: string
          seq?: number | null
          user_id?: string
        }
        Relationships: []
      }
      bookmark_categories: {
        Row: {
          created_at: string
          id: string
          name: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      bookmark_preview_calls: {
        Row: {
          calls: string[]
          user_id: string
        }
        Insert: {
          calls?: string[]
          user_id: string
        }
        Update: {
          calls?: string[]
          user_id?: string
        }
        Relationships: []
      }
      bookmarks: {
        Row: {
          category_id: string | null
          created_at: string
          description: string | null
          id: string
          is_read: boolean
          thumbnail: string | null
          title: string | null
          updated_at: string
          url: string
          user_id: string
        }
        Insert: {
          category_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          is_read?: boolean
          thumbnail?: string | null
          title?: string | null
          updated_at?: string
          url: string
          user_id: string
        }
        Update: {
          category_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          is_read?: boolean
          thumbnail?: string | null
          title?: string | null
          updated_at?: string
          url?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "bookmarks_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "bookmark_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_event_tombstones: {
        Row: {
          calendar_id: string
          created_at: string
          google_event_id: string
          user_id: string
        }
        Insert: {
          calendar_id?: string
          created_at?: string
          google_event_id: string
          user_id: string
        }
        Update: {
          calendar_id?: string
          created_at?: string
          google_event_id?: string
          user_id?: string
        }
        Relationships: []
      }
      calendar_events: {
        Row: {
          all_day: boolean
          calendar_id: string
          created_at: string
          description: string | null
          end_at: string
          google_event_id: string | null
          id: string
          location: string | null
          start_at: string
          synced_at: string | null
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          all_day?: boolean
          calendar_id?: string
          created_at?: string
          description?: string | null
          end_at: string
          google_event_id?: string | null
          id?: string
          location?: string | null
          start_at: string
          synced_at?: string | null
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          all_day?: boolean
          calendar_id?: string
          created_at?: string
          description?: string | null
          end_at?: string
          google_event_id?: string | null
          id?: string
          location?: string | null
          start_at?: string
          synced_at?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      conversations: {
        Row: {
          created_at: string
          id: string
          kind: string
          title: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          kind?: string
          title?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          title?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      core_release_challenges: {
        Row: {
          created_at: string
          failed_attempts: number
          locked_until: string | null
          otp_sent_at: string | null
          otp_verified_at: string | null
          password_verified_at: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          failed_attempts?: number
          locked_until?: string | null
          otp_sent_at?: string | null
          otp_verified_at?: string | null
          password_verified_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          failed_attempts?: number
          locked_until?: string | null
          otp_sent_at?: string | null
          otp_verified_at?: string | null
          password_verified_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      devices: {
        Row: {
          agent_catalog: Json | null
          created_at: string
          id: string
          is_core: boolean
          last_seen_at: string | null
          memory_enabled: boolean
          memory_status: string
          name: string
          platform: string | null
          public_key: string | null
          push_token: string | null
          revoked_at: string | null
          session_id: string | null
          type: string
          updated_at: string
          user_id: string
        }
        Insert: {
          agent_catalog?: Json | null
          created_at?: string
          id?: string
          is_core?: boolean
          last_seen_at?: string | null
          memory_enabled?: boolean
          memory_status?: string
          name: string
          platform?: string | null
          public_key?: string | null
          push_token?: string | null
          revoked_at?: string | null
          session_id?: string | null
          type: string
          updated_at?: string
          user_id: string
        }
        Update: {
          agent_catalog?: Json | null
          created_at?: string
          id?: string
          is_core?: boolean
          last_seen_at?: string | null
          memory_enabled?: boolean
          memory_status?: string
          name?: string
          platform?: string | null
          public_key?: string | null
          push_token?: string | null
          revoked_at?: string | null
          session_id?: string | null
          type?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      file_transfers: {
        Row: {
          acked_device_ids: string[]
          created_at: string
          expires_at: string
          file_name: string | null
          id: string
          mime_type: string | null
          r2_key: string
          size: number
          target_device_ids: string[]
          updated_at: string
          uploader_device_id: string | null
          user_id: string
        }
        Insert: {
          acked_device_ids?: string[]
          created_at?: string
          expires_at?: string
          file_name?: string | null
          id?: string
          mime_type?: string | null
          r2_key: string
          size: number
          target_device_ids?: string[]
          updated_at?: string
          uploader_device_id?: string | null
          user_id: string
        }
        Update: {
          acked_device_ids?: string[]
          created_at?: string
          expires_at?: string
          file_name?: string | null
          id?: string
          mime_type?: string | null
          r2_key?: string
          size?: number
          target_device_ids?: string[]
          updated_at?: string
          uploader_device_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "file_transfers_uploader_device_id_fkey"
            columns: ["uploader_device_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id"]
          },
        ]
      }
      google_accounts: {
        Row: {
          calendar_id: string
          channel_expires_at: string | null
          channel_id: string | null
          channel_resource_id: string | null
          connected_at: string
          google_email: string | null
          granted_scopes: string | null
          last_synced_at: string | null
          refresh_token: string
          sync_error: string | null
          sync_token: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          calendar_id?: string
          channel_expires_at?: string | null
          channel_id?: string | null
          channel_resource_id?: string | null
          connected_at?: string
          google_email?: string | null
          granted_scopes?: string | null
          last_synced_at?: string | null
          refresh_token: string
          sync_error?: string | null
          sync_token?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          calendar_id?: string
          channel_expires_at?: string | null
          channel_id?: string | null
          channel_resource_id?: string | null
          connected_at?: string
          google_email?: string | null
          granted_scopes?: string | null
          last_synced_at?: string | null
          refresh_token?: string
          sync_error?: string | null
          sync_token?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      google_calendars: {
        Row: {
          access_role: string
          calendar_id: string
          channel_expires_at: string | null
          channel_id: string | null
          channel_resource_id: string | null
          color: string | null
          created_at: string
          hidden: boolean
          is_primary: boolean
          last_synced_at: string | null
          selected: boolean
          summary: string
          sync_error: string | null
          sync_token: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          access_role: string
          calendar_id: string
          channel_expires_at?: string | null
          channel_id?: string | null
          channel_resource_id?: string | null
          color?: string | null
          created_at?: string
          hidden?: boolean
          is_primary?: boolean
          last_synced_at?: string | null
          selected?: boolean
          summary?: string
          sync_error?: string | null
          sync_token?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          access_role?: string
          calendar_id?: string
          channel_expires_at?: string | null
          channel_id?: string | null
          channel_resource_id?: string | null
          color?: string | null
          created_at?: string
          hidden?: boolean
          is_primary?: boolean
          last_synced_at?: string | null
          selected?: boolean
          summary?: string
          sync_error?: string | null
          sync_token?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      memory_backups: {
        Row: {
          created_at: string
          id: string
          r2_key: string
          size: number
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          r2_key: string
          size: number
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          r2_key?: string
          size?: number
          user_id?: string
        }
        Relationships: []
      }
      messages: {
        Row: {
          attachment_transfer_ids: string[]
          content: string
          conversation_id: string | null
          created_at: string
          device_id: string | null
          edited_at: string | null
          engine: string | null
          id: string
          reply_to_id: string | null
          role: string
          run_id: string | null
          status: string
          surface_ids: string[]
          updated_at: string
          user_id: string
        }
        Insert: {
          attachment_transfer_ids?: string[]
          content?: string
          conversation_id?: string | null
          created_at?: string
          device_id?: string | null
          edited_at?: string | null
          engine?: string | null
          id?: string
          reply_to_id?: string | null
          role: string
          run_id?: string | null
          status?: string
          surface_ids?: string[]
          updated_at?: string
          user_id: string
        }
        Update: {
          attachment_transfer_ids?: string[]
          content?: string
          conversation_id?: string | null
          created_at?: string
          device_id?: string | null
          edited_at?: string | null
          engine?: string | null
          id?: string
          reply_to_id?: string | null
          role?: string
          run_id?: string | null
          status?: string
          surface_ids?: string[]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_reply_to_id_fkey"
            columns: ["reply_to_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
        ]
      }
      notepad_notes: {
        Row: {
          content: string
          created_at: string
          head: string | null
          id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          content?: string
          created_at?: string
          head?: string | null
          id?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          head?: string | null
          id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          created_at: string
          fire_at: string
          id: string
          reminder_id: string
          sent_at: string | null
          skipped: boolean
          user_id: string
        }
        Insert: {
          created_at?: string
          fire_at: string
          id?: string
          reminder_id: string
          sent_at?: string | null
          skipped?: boolean
          user_id: string
        }
        Update: {
          created_at?: string
          fire_at?: string
          id?: string
          reminder_id?: string
          sent_at?: string | null
          skipped?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_reminder_id_fkey"
            columns: ["reminder_id"]
            isOneToOne: false
            referencedRelation: "reminders"
            referencedColumns: ["id"]
          },
        ]
      }
      oauth_states: {
        Row: {
          code_verifier: string
          created_at: string
          expires_at: string
          redirect_uri: string
          state: string
          user_id: string
        }
        Insert: {
          code_verifier: string
          created_at?: string
          expires_at?: string
          redirect_uri: string
          state: string
          user_id: string
        }
        Update: {
          code_verifier?: string
          created_at?: string
          expires_at?: string
          redirect_uri?: string
          state?: string
          user_id?: string
        }
        Relationships: []
      }
      pairing_attempts: {
        Row: {
          created_at: string
          id: number
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: never
          user_id: string
        }
        Update: {
          created_at?: string
          id?: never
          user_id?: string
        }
        Relationships: []
      }
      pairing_codes: {
        Row: {
          code: string
          core_device_id: string
          created_at: string
          expires_at: string
          id: string
          used_at: string | null
          used_by_device_id: string | null
          user_id: string
        }
        Insert: {
          code: string
          core_device_id: string
          created_at?: string
          expires_at?: string
          id?: string
          used_at?: string | null
          used_by_device_id?: string | null
          user_id: string
        }
        Update: {
          code?: string
          core_device_id?: string
          created_at?: string
          expires_at?: string
          id?: string
          used_at?: string | null
          used_by_device_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pairing_codes_core_device_id_fkey"
            columns: ["core_device_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pairing_codes_used_by_device_id_fkey"
            columns: ["used_by_device_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id"]
          },
        ]
      }
      pets: {
        Row: {
          born_on: string
          care_days: number
          fed_on: string | null
          fullness: number
          last_care_day: string | null
          mood: number
          played_on: string | null
          preset_id: string
          state_at: string
          treats: number
          treats_on: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          born_on: string
          care_days?: number
          fed_on?: string | null
          fullness?: number
          last_care_day?: string | null
          mood?: number
          played_on?: string | null
          preset_id: string
          state_at?: string
          treats?: number
          treats_on?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          born_on?: string
          care_days?: number
          fed_on?: string | null
          fullness?: number
          last_care_day?: string | null
          mood?: number
          played_on?: string | null
          preset_id?: string
          state_at?: string
          treats?: number
          treats_on?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          display_name: string | null
          email: string | null
          id: string
          locale: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          id: string
          locale?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          id?: string
          locale?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      reminder_defaults: {
        Row: {
          offsets_min: number[]
          updated_at: string
          user_id: string
        }
        Insert: {
          offsets_min?: number[]
          updated_at?: string
          user_id: string
        }
        Update: {
          offsets_min?: number[]
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      reminders: {
        Row: {
          created_at: string
          id: string
          is_default: boolean
          offset_min: number
          target_id: string
          target_type: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_default?: boolean
          offset_min: number
          target_id: string
          target_type: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_default?: boolean
          offset_min?: number
          target_id?: string
          target_type?: string
          user_id?: string
        }
        Relationships: []
      }
      storage_files: {
        Row: {
          created_at: string
          file_name: string
          folder_id: string | null
          id: string
          mime_type: string | null
          origin_transfer_id: string | null
          restore_requested_at: string | null
          restored_at: string | null
          size: number
          transfer_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          file_name: string
          folder_id?: string | null
          id?: string
          mime_type?: string | null
          origin_transfer_id?: string | null
          restore_requested_at?: string | null
          restored_at?: string | null
          size?: number
          transfer_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          file_name?: string
          folder_id?: string | null
          id?: string
          mime_type?: string | null
          origin_transfer_id?: string | null
          restore_requested_at?: string | null
          restored_at?: string | null
          size?: number
          transfer_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "storage_files_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "storage_folders"
            referencedColumns: ["id"]
          },
        ]
      }
      storage_folders: {
        Row: {
          created_at: string
          id: string
          name: string
          parent_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          parent_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          parent_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "storage_folders_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "storage_folders"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          created_at: string
          expires_at: string | null
          plan: string
          status: string
          store: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          expires_at?: string | null
          plan: string
          status: string
          store?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          expires_at?: string | null
          plan?: string
          status?: string
          store?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      todo_categories: {
        Row: {
          created_at: string
          id: string
          name: string
          sort_order: number
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          sort_order?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          sort_order?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      todos: {
        Row: {
          category_id: string | null
          created_at: string
          done: boolean
          done_at: string | null
          due_at: string | null
          id: string
          memo: string | null
          sort_order: number
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          category_id?: string | null
          created_at?: string
          done?: boolean
          done_at?: string | null
          due_at?: string | null
          id?: string
          memo?: string | null
          sort_order?: number
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          category_id?: string | null
          created_at?: string
          done?: boolean
          done_at?: string | null
          due_at?: string | null
          id?: string
          memo?: string | null
          sort_order?: number
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "todos_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "todo_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      ui_surfaces: {
        Row: {
          a2ui_version: string
          catalog_id: string
          created_at: string
          data_model: Json
          id: string
          message_id: string
          operations: Json
          surface_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          a2ui_version?: string
          catalog_id: string
          created_at?: string
          data_model?: Json
          id?: string
          message_id: string
          operations?: Json
          surface_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          a2ui_version?: string
          catalog_id?: string
          created_at?: string
          data_model?: Json
          id?: string
          message_id?: string
          operations?: Json
          surface_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ui_surfaces_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      google_accounts_public: {
        Row: {
          calendar_id: string | null
          can_list_calendars: boolean | null
          channel_expires_at: string | null
          connected_at: string | null
          google_email: string | null
          last_synced_at: string | null
          sync_error: string | null
          updated_at: string | null
          user_id: string | null
        }
        Insert: {
          calendar_id?: string | null
          can_list_calendars?: never
          channel_expires_at?: string | null
          connected_at?: string | null
          google_email?: string | null
          last_synced_at?: never
          sync_error?: string | null
          updated_at?: string | null
          user_id?: string | null
        }
        Update: {
          calendar_id?: string | null
          can_list_calendars?: never
          channel_expires_at?: string | null
          connected_at?: string | null
          google_email?: string | null
          last_synced_at?: never
          sync_error?: string | null
          updated_at?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      apply_default_reminders: {
        Args: {
          p_id: string
          p_target_at: string
          p_type: string
          p_user_id: string
        }
        Returns: undefined
      }
      bind_device_session: { Args: { p_device_id: string }; Returns: undefined }
      calendar_events_needing_push: {
        Args: { p_limit?: number; p_older_than: string }
        Returns: {
          all_day: boolean
          calendar_id: string
          created_at: string
          description: string | null
          end_at: string
          google_event_id: string | null
          id: string
          location: string | null
          start_at: string
          synced_at: string | null
          title: string
          updated_at: string
          user_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "calendar_events"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_due_notifications: {
        Args: { p_early?: string; p_late?: string; p_limit?: number }
        Returns: {
          fire_at: string
          id: string
          offset_min: number
          reminder_id: string
          target_at: string
          target_id: string
          target_type: string
          title: string
          user_id: string
        }[]
      }
      claim_pairing_code: {
        Args: {
          p_code: string
          p_device_name: string
          p_device_type: string
          p_platform: string
          p_public_key: string
        }
        Returns: {
          agent_catalog: Json | null
          created_at: string
          id: string
          is_core: boolean
          last_seen_at: string | null
          memory_enabled: boolean
          memory_status: string
          name: string
          platform: string | null
          public_key: string | null
          push_token: string | null
          revoked_at: string | null
          session_id: string | null
          type: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "devices"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      cleanup_agui_event_blobs: { Args: never; Returns: number }
      consume_bookmark_preview: { Args: { p_user_id: string }; Returns: number }
      create_pairing_code: {
        Args: { p_device_id?: string }
        Returns: {
          code: string
          core_device_id: string
          created_at: string
          expires_at: string
          id: string
          used_at: string | null
          used_by_device_id: string | null
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "pairing_codes"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      delete_calendar_events_local: {
        Args: { p_calendar_id: string; p_user_id: string }
        Returns: number
      }
      delete_conversation: {
        Args: { p_conversation_id: string }
        Returns: undefined
      }
      delete_event_local: { Args: { p_event_id: string }; Returns: undefined }
      delete_messages_between: {
        Args: { p_conversation_id?: string; p_from: string; p_to: string }
        Returns: number
      }
      device_session_signed_out: {
        Args: { p_session_id: string; p_type: string; p_user_id: string }
        Returns: boolean
      }
      drop_dead_revoked_sessions: { Args: never; Returns: number }
      heartbeat: { Args: { p_device_id: string }; Returns: string }
      internal_function_bearer: { Args: never; Returns: string }
      invoke_edge_function: {
        Args: { p_body?: Json; p_path: string }
        Returns: number
      }
      invoke_send_reminders: { Args: never; Returns: number }
      is_active_device: { Args: { p_device_id: string }; Returns: boolean }
      pet_care: {
        Args: { p_action: string; p_local_day: string; p_preset_id: string }
        Returns: {
          born_on: string
          care_days: number
          fed_on: string | null
          fullness: number
          last_care_day: string | null
          mood: number
          played_on: string | null
          preset_id: string
          state_at: string
          treats: number
          treats_on: string | null
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "pets"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      pet_day_ok: { Args: { p_local_day: string }; Returns: boolean }
      pet_import: {
        Args: {
          p_born_on: string
          p_care_days: number
          p_fed_on: string
          p_last_care_day: string
          p_played_on: string
          p_preset_id: string
        }
        Returns: {
          born_on: string
          care_days: number
          fed_on: string | null
          fullness: number
          last_care_day: string | null
          mood: number
          played_on: string | null
          preset_id: string
          state_at: string
          treats: number
          treats_on: string | null
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "pets"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      refresh_reminder_notifications: {
        Args: { p_reminder_id: string }
        Returns: undefined
      }
      refresh_target_notifications: {
        Args: { p_id: string; p_type: string }
        Returns: undefined
      }
      register_device: {
        Args: {
          p_device_name: string
          p_device_type?: string
          p_platform: string
          p_public_key: string
        }
        Returns: {
          agent_catalog: Json | null
          created_at: string
          id: string
          is_core: boolean
          last_seen_at: string | null
          memory_enabled: boolean
          memory_status: string
          name: string
          platform: string | null
          public_key: string | null
          push_token: string | null
          revoked_at: string | null
          session_id: string | null
          type: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "devices"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      register_this_device: {
        Args: {
          p_device_name: string
          p_device_type: string
          p_platform: string
          p_public_key: string
        }
        Returns: {
          agent_catalog: Json | null
          created_at: string
          id: string
          is_core: boolean
          last_seen_at: string | null
          memory_enabled: boolean
          memory_status: string
          name: string
          platform: string | null
          public_key: string | null
          push_token: string | null
          revoked_at: string | null
          session_id: string | null
          type: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "devices"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      release_notification: { Args: { p_id: string }; Returns: undefined }
      reminder_target_time: {
        Args: { p_id: string; p_type: string }
        Returns: string
      }
      revoke_device: {
        Args: { p_device_id: string }
        Returns: {
          agent_catalog: Json | null
          created_at: string
          id: string
          is_core: boolean
          last_seen_at: string | null
          memory_enabled: boolean
          memory_status: string
          name: string
          platform: string | null
          public_key: string | null
          push_token: string | null
          revoked_at: string | null
          session_id: string | null
          type: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "devices"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      revoke_device_session: {
        Args: { p_session_id: string; p_user_id: string }
        Returns: boolean
      }
      set_core: {
        Args: { p_device_id: string; p_on: boolean }
        Returns: {
          agent_catalog: Json | null
          created_at: string
          id: string
          is_core: boolean
          last_seen_at: string | null
          memory_enabled: boolean
          memory_status: string
          name: string
          platform: string | null
          public_key: string | null
          push_token: string | null
          revoked_at: string | null
          session_id: string | null
          type: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "devices"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sign_out_device: {
        Args: { p_device_id: string }
        Returns: {
          agent_catalog: Json | null
          created_at: string
          id: string
          is_core: boolean
          last_seen_at: string | null
          memory_enabled: boolean
          memory_status: string
          name: string
          platform: string | null
          public_key: string | null
          push_token: string | null
          revoked_at: string | null
          session_id: string | null
          type: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "devices"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      storage_folder_is_mine: { Args: { folder: string }; Returns: boolean }
      subscription_state: {
        Args: { p_user_id: string }
        Returns: {
          entitled: boolean
          expires_at: string
          status: string
        }[]
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const

