import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Star, Trash2, Mail, MailOpen, CheckCheck, AlertCircle, Undo2, Archive, WifiOff, Square, CheckSquare, X } from "lucide-react";
import { cacheEmails, getCachedEmails, removeCachedEmail, updateCachedEmail, isOnline, onOnlineStatusChange } from "@/lib/offlineCache";
import { SwipeableEmailItem } from "@/components/SwipeableEmailItem";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNow, format } from "date-fns";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

interface Email {
  id: string;
  user_id: string;
  folder_id: string;
  email_address_id: string;
  original_folder_id?: string | null;
  from_address: string;
  to_addresses: string[];
  cc_addresses?: string[] | null;
  bcc_addresses?: string[] | null;
  reply_to?: string | null;
  subject: string;
  body_html: string;
  body_text: string;
  is_read: boolean;
  is_starred: boolean;
  is_important: boolean;
  snoozed_until: string | null;
  sent_at: string;
  received_at: string;
  thread_id: string | null;
  created_at?: string;
}

interface EmailThread {
  thread_id: string;
  emails: Email[];
  latest_email: Email;
  unread_count: number;
}

interface EmailListProps {
  folderId: string | null;
  emailAddressId: string | null;
  onEmailSelect: (email: Email) => void;
  refreshTrigger: number;
  searchQuery?: string;
}

export const EmailList = ({ folderId, emailAddressId, onEmailSelect, refreshTrigger, searchQuery }: EmailListProps) => {
  const [emails, setEmails] = useState<Email[]>([]);
  const [threads, setThreads] = useState<EmailThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [isTrashFolder, setIsTrashFolder] = useState(false);
  const [offline, setOffline] = useState(!isOnline());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectMode, setSelectMode] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    fetchEmails();
    checkIfTrashFolder();
  }, [folderId, emailAddressId, refreshTrigger, searchQuery]);

  // Track online/offline status
  useEffect(() => {
    const cleanup = onOnlineStatusChange((online) => {
      setOffline(!online);
      if (online) {
        fetchEmails(); // Re-fetch when back online
      }
    });
    return cleanup;
  }, []);

  const checkIfTrashFolder = async () => {
    if (!folderId) {
      setIsTrashFolder(false);
      return;
    }

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data: folder } = await supabase
        .from("folders")
        .select("type")
        .eq("id", folderId)
        .single();

      setIsTrashFolder(folder?.type === "trash");
    } catch (error) {
      console.error("Error checking folder type:", error);
    }
  };

  useEffect(() => {
    // Group emails into threads
    groupEmailsIntoThreads(emails);
  }, [emails]);

  // Real-time subscription for new emails
  useEffect(() => {
    if (!emailAddressId) return;

    // The dashboard keeps desktop and mobile lists mounted together for
    // responsive transitions. Each list needs its own topic; reusing a topic
    // can make Supabase attach callbacks to an already-subscribed channel.
    const channel = supabase
      .channel(`emails-changes-${crypto.randomUUID()}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'emails'
        },
        async (payload) => {
          const newEmail = payload.new as Email;
          
          // Get current user to filter emails
          const { data: { user } } = await supabase.auth.getUser();
          if (!user || newEmail.user_id !== user.id) return;
          
          // A primary mailbox also receives mail addressed to any alias
          // attached to that primary address.
          let addressMatches = newEmail.email_address_id === emailAddressId;
          if (emailAddressId !== "all" && !addressMatches) {
            const { data: aliasAddress } = await supabase
              .from("email_addresses")
              .select("id")
              .eq("id", newEmail.email_address_id)
              .eq("user_id", user.id)
              .eq("is_alias", true)
              .eq("alias_for_id", emailAddressId)
              .maybeSingle();
            addressMatches = !!aliasAddress;
          }
          if (!addressMatches && emailAddressId !== "all") return;
          
          // Only add email if it matches current folder or no folder is selected
          if (!folderId || newEmail.folder_id === folderId) {
            setEmails(prevEmails => [newEmail, ...prevEmails]);
            
            // Show toast notification for new inbox emails
            if (newEmail.folder_id === folderId) {
              toast({
                title: "New Email",
                description: `From: ${newEmail.from_address}`,
              });
            }
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [folderId, emailAddressId, toast]);

  const fetchEmails = async () => {
    setLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        // Offline fallback: try cache without user ID filter
        if (!isOnline()) {
          const cached = await getCachedEmails({ folderId, emailAddressId, searchQuery });
          setEmails(cached);
        }
        setLoading(false);
        return;
      }

      // Don't fetch if no email address is selected
      if (!emailAddressId) {
        setEmails([]);
        setLoading(false);
        return;
      }

      // If offline, serve from cache
      if (!isOnline()) {
        const cached = await getCachedEmails({ userId: user.id, folderId, emailAddressId, searchQuery });
        setEmails(cached);
        setLoading(false);
        return;
      }

      let query = supabase
        .from("emails")
        .select("id,user_id,folder_id,email_address_id,original_folder_id,from_address,to_addresses,cc_addresses,bcc_addresses,reply_to,subject,body_text,is_read,is_starred,is_important,snoozed_until,sent_at,received_at,thread_id,created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });

      // A mailbox includes its aliases. Aliases are owned by the primary
      // mailbox through alias_for_id, so selecting the primary address always
      // shows mail delivered to the primary address and every alias attached
      // to it. A newly-created secondary mailbox never takes ownership of
      // those aliases.
      if (emailAddressId !== "all") {
        const { data: selectedAddress, error: addressError } = await supabase
          .from("email_addresses")
          .select("id, is_alias, is_primary")
          .eq("id", emailAddressId)
          .eq("user_id", user.id)
          .maybeSingle();

        if (addressError) throw addressError;

        let mailboxAddressIds = [emailAddressId];

        if (selectedAddress?.is_primary && !selectedAddress.is_alias) {
          const { data: aliases, error: aliasesError } = await supabase
            .from("email_addresses")
            .select("id")
            .eq("user_id", user.id)
            .eq("is_alias", true)
            .eq("alias_for_id", emailAddressId);

          if (aliasesError) throw aliasesError;
          mailboxAddressIds = [
            emailAddressId,
            ...(aliases || []).map((alias) => alias.id),
          ];
        }

        query = query.in("email_address_id", mailboxAddressIds);
      }

      if (folderId) {
        query = query.eq("folder_id", folderId);
      }

      const { data, error } = await query;

      if (error) throw error;
      
      let filteredEmails = (data || []) as unknown as Email[];

      // Cache ALL fetched emails for offline use (before search filter)
      if (data && data.length > 0) {
        cacheEmails(data);
      }
      
      // Apply search filter if searchQuery exists
      if (searchQuery && searchQuery.trim()) {
        const searchLower = searchQuery.toLowerCase();
        filteredEmails = filteredEmails.filter(email => 
          email.subject.toLowerCase().includes(searchLower) ||
          email.from_address.toLowerCase().includes(searchLower) ||
          email.body_text?.toLowerCase().includes(searchLower) ||
          email.to_addresses.some((addr: string) => addr.toLowerCase().includes(searchLower))
        );
      }
      
      setEmails(filteredEmails);
    } catch (error: any) {
      console.error("Error fetching emails:", error);
      // Fallback to cache on network error
      try {
        const { data: { user } } = await supabase.auth.getUser();
        const cached = await getCachedEmails({ userId: user?.id, folderId, emailAddressId, searchQuery });
        if (cached.length > 0) {
          setEmails(cached);
          toast({ title: "Offline mode", description: "Showing cached emails" });
          return;
        }
      } catch {}
      toast({
        title: "Error",
        description: "Failed to load emails",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const groupEmailsIntoThreads = (emailList: Email[]) => {
    const threadMap = new Map<string, Email[]>();
    const emailIdSet = new Set(emailList.map(e => e.id));

    // First pass: collect all thread IDs that are being used
    const activeThreadIds = new Set<string>();
    emailList.forEach(email => {
      if (email.thread_id) {
        activeThreadIds.add(email.thread_id);
      }
    });

    // Group emails by thread_id or by their own ID if they're a thread parent
    emailList.forEach(email => {
      if (email.thread_id) {
        // Email is part of a thread
        const existing = threadMap.get(email.thread_id) || [];
        threadMap.set(email.thread_id, [...existing, email]);
      } else if (activeThreadIds.has(email.id)) {
        // Email's ID is being used as a thread_id by other emails, so it's a thread parent
        const existing = threadMap.get(email.id) || [];
        threadMap.set(email.id, [...existing, email]);
      } else {
        // Truly standalone email - use its own ID as thread identifier
        threadMap.set(email.id, [email]);
      }
    });

    // Create thread objects
    const threadList: EmailThread[] = [];

    threadMap.forEach((threadEmails, threadId) => {
      const sortedEmails = threadEmails.sort((a, b) => 
        new Date(b.created_at || b.received_at || b.sent_at).getTime() - 
        new Date(a.created_at || a.received_at || a.sent_at).getTime()
      );
      
      const unreadCount = sortedEmails.filter(e => !e.is_read).length;
      
      threadList.push({
        thread_id: threadId,
        emails: sortedEmails,
        latest_email: sortedEmails[0],
        unread_count: unreadCount,
      });
    });

    // Sort threads by latest email date
    threadList.sort((a, b) => {
      const dateA = new Date(a.latest_email.created_at || a.latest_email.received_at || a.latest_email.sent_at).getTime();
      const dateB = new Date(b.latest_email.created_at || b.latest_email.received_at || b.latest_email.sent_at).getTime();
      return dateB - dateA;
    });

    setThreads(threadList);
  };

  const toggleStar = async (emailId: string, currentStarred: boolean) => {
    try {
      // Optimistic local update
      setEmails(emails.map(email => 
        email.id === emailId ? { ...email, is_starred: !currentStarred } : email
      ));
      updateCachedEmail(emailId, { is_starred: !currentStarred });

      if (isOnline()) {
        const { error } = await supabase
          .from("emails")
          .update({ is_starred: !currentStarred })
          .eq("id", emailId);
        if (error) throw error;
      }
    } catch (error: any) {
      toast({
        title: "Error",
        description: "Failed to update email",
        variant: "destructive",
      });
    }
  };

  const deleteEmail = async (emailId: string) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // Get trash folder
      const { data: trashFolder } = await supabase
        .from("folders")
        .select("id")
        .eq("user_id", user.id)
        .eq("type", "trash")
        .single();

      if (!trashFolder) {
        throw new Error("Trash folder not found");
      }

      // Get the email to check if it's already in trash
      const email = emails.find(e => e.id === emailId);
      const isInTrash = email?.folder_id === trashFolder.id;

      if (isInTrash) {
        // Permanently delete if already in trash
        const { error } = await supabase
          .from("emails")
          .delete()
          .eq("id", emailId);

        if (error) throw error;

        toast({
          title: "Permanently deleted",
          description: "Email permanently removed",
        });
      } else {
        // Move to trash and save original folder for restore
        const { error } = await supabase
          .from("emails")
          .update({ 
            folder_id: trashFolder.id,
            original_folder_id: email?.folder_id,
            deleted_at: new Date().toISOString()
          })
          .eq("id", emailId);

        if (error) throw error;

        toast({
          title: "Moved to trash",
          description: "Email will be permanently deleted after 7 days",
        });
      }
      
      setEmails(emails.filter(email => email.id !== emailId));
    } catch (error: any) {
      toast({
        title: "Error",
        description: "Failed to delete email",
        variant: "destructive",
      });
    }
  };

  const restoreEmail = async (emailId: string) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // Get the email to find its original folder
      const email = emails.find(e => e.id === emailId);
      
      if (!email?.original_folder_id) {
        // If no original folder, restore to inbox
        const { data: inboxFolder } = await supabase
          .from("folders")
          .select("id")
          .eq("user_id", user.id)
          .eq("type", "inbox")
          .single();

        if (!inboxFolder) {
          throw new Error("Inbox folder not found");
        }

        const { error } = await supabase
          .from("emails")
          .update({ 
            folder_id: inboxFolder.id,
            deleted_at: null,
            original_folder_id: null
          })
          .eq("id", emailId);

        if (error) throw error;
      } else {
        // Restore to original folder
        const { error } = await supabase
          .from("emails")
          .update({ 
            folder_id: email.original_folder_id,
            deleted_at: null,
            original_folder_id: null
          })
          .eq("id", emailId);

        if (error) throw error;
      }

      toast({
        title: "Restored",
        description: "Email restored successfully",
      });
      
      setEmails(emails.filter(e => e.id !== emailId));
    } catch (error: any) {
      toast({
        title: "Error",
        description: "Failed to restore email",
        variant: "destructive",
      });
    }
  };

  // Helper function to get initials from email
  const getInitials = (email: string) => {
    return email.charAt(0).toUpperCase();
  };

  // Helper function to format time (Gmail style)
  const formatTime = (date: string) => {
    const emailDate = new Date(date);
    const now = new Date();
    const diffInHours = (now.getTime() - emailDate.getTime()) / (1000 * 60 * 60);
    
    if (diffInHours < 24) {
      return format(emailDate, 'HH:mm');
    }
    return format(emailDate, 'MMM dd');
  };

  const getParticipantCount = (email: Email): number => {
    const allAddresses = new Set([
      email.from_address,
      ...email.to_addresses,
      ...(email.cc_addresses || []),
    ]);
    return allAddresses.size;
  };

  const toggleSelectMode = () => {
    setSelectMode(v => !v);
    setSelectedIds(new Set());
  };

  const toggleSelectId = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    setSelectedIds(new Set(threads.map(t => t.latest_email.id)));
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
    setSelectMode(false);
  };

  const bulkMarkAsRead = async () => {
    if (selectedIds.size === 0) return;
    try {
      const ids = Array.from(selectedIds);
      const { error } = await supabase
        .from("emails")
        .update({ is_read: true })
        .in("id", ids);
      if (error) throw error;
      setEmails(emails.map(e => selectedIds.has(e.id) ? { ...e, is_read: true } : e));
      toast({ title: `${ids.length} email${ids.length !== 1 ? 's' : ''} marked as read` });
      clearSelection();
    } catch {
      toast({ variant: "destructive", title: "Failed to mark as read" });
    }
  };

  const bulkDelete = async () => {
    if (selectedIds.size === 0) return;
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data: trashFolder } = await supabase
        .from("folders")
        .select("id")
        .eq("user_id", user.id)
        .eq("type", "trash")
        .single();
      if (!trashFolder) throw new Error("Trash not found");
      const ids = Array.from(selectedIds);
      if (isTrashFolder) {
        for (const id of ids) {
          await supabase.from("emails").delete().eq("id", id);
        }
        toast({ title: `${ids.length} email${ids.length !== 1 ? 's' : ''} permanently deleted` });
      } else {
        for (const id of ids) {
          const em = emails.find(e => e.id === id);
          await supabase.from("emails").update({
            folder_id: trashFolder.id,
            original_folder_id: em?.folder_id,
            deleted_at: new Date().toISOString(),
          }).eq("id", id);
        }
        toast({ title: `${ids.length} email${ids.length !== 1 ? 's' : ''} moved to trash` });
      }
      setEmails(emails.filter(e => !selectedIds.has(e.id)));
      clearSelection();
    } catch {
      toast({ variant: "destructive", title: "Failed to delete emails" });
    }
  };

  const handleMarkAllAsRead = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const query = supabase
        .from("emails")
        .update({ is_read: true })
        .eq("user_id", user.id)
        .eq("is_read", false);

      if (folderId) {
        query.eq("folder_id", folderId);
      }

      const { error } = await query;

      if (error) throw error;

      toast({
        title: "All emails marked as read",
      });

      // Refresh the email list
      fetchEmails();
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Error marking emails as read",
        description: error.message,
      });
    }
  };

  const handleDeleteAll = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // Get trash folder
      const { data: trashFolder } = await supabase
        .from("folders")
        .select("id")
        .eq("user_id", user.id)
        .eq("type", "trash")
        .single();

      if (!trashFolder) {
        throw new Error("Trash folder not found");
      }

      const isInTrash = folderId === trashFolder.id;

      if (isInTrash) {
        // Permanently delete all emails in trash
        const { error } = await supabase
          .from("emails")
          .delete()
          .eq("user_id", user.id)
          .eq("folder_id", folderId);

        if (error) throw error;

        toast({
          title: "Permanently deleted",
          description: "All emails permanently removed",
        });
      } else {
        // Move all emails to trash with original folder saved
        const emailsToUpdate = emails.map(email => ({
          id: email.id,
          folder_id: trashFolder.id,
          original_folder_id: email.folder_id,
          deleted_at: new Date().toISOString()
        }));

        for (const emailUpdate of emailsToUpdate) {
          await supabase
            .from("emails")
            .update({
              folder_id: emailUpdate.folder_id,
              original_folder_id: emailUpdate.original_folder_id,
              deleted_at: emailUpdate.deleted_at
            })
            .eq("id", emailUpdate.id);
        }

        toast({
          title: "Moved to trash",
          description: "All emails will be permanently deleted after 7 days",
        });
      }

      // Refresh the email list
      fetchEmails();
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Error deleting emails",
        description: error.message,
      });
    }
  };

  if (loading) {
    return (
      <div className="flex h-full flex-col bg-background">
        <div className="flex items-center justify-between bg-card px-4 py-3">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-8 w-20 rounded-xl" />
        </div>
        <div className="space-y-3 p-4">
        {[1, 2, 3, 4, 5, 6].map(i => (
          <div key={i} className="flex items-start gap-3 rounded bg-card p-4">
            <Skeleton className="h-10 w-10 rounded-full flex-shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-3 w-12" />
              </div>
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-full" />
            </div>
          </div>
        ))}
        </div>
      </div>
    );
  }

  if (threads.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-64 text-muted-foreground px-8">
        <div className="h-16 w-16 rounded bg-muted flex items-center justify-center mb-4">
          <Mail className="h-7 w-7 opacity-40" />
        </div>
        <p className="font-medium text-sm">No emails here</p>
        <p className="text-xs mt-1 opacity-70">Messages will appear when you receive them</p>
      </div>
    );
  }

  const hasUnreadEmails = threads.some(thread => thread.unread_count > 0);
  const allSelected = threads.length > 0 && threads.every(t => selectedIds.has(t.latest_email.id));

  return (
    <div className="flex flex-col h-full">
      {offline && (
        <div className="flex items-center gap-2 px-4 py-2 bg-amber-500/10 border-b border-amber-500/20 text-amber-700 dark:text-amber-400">
          <WifiOff className="h-3.5 w-3.5" />
          <span className="text-xs font-semibold">You're offline — showing cached emails</span>
        </div>
      )}

      {/* Bulk selection bar */}
      {selectMode ? (
        <div className="flex items-center gap-2 px-4 py-2.5 bg-card border-b flex-shrink-0">
          <button
            onClick={allSelected ? () => setSelectedIds(new Set()) : selectAll}
            className="flex items-center gap-2 text-xs font-medium text-foreground hover:text-primary transition-colors"
          >
            {allSelected
              ? <CheckSquare className="h-4 w-4 text-primary" />
              : <Square className="h-4 w-4" />
            }
            {selectedIds.size > 0 ? `${selectedIds.size} selected` : "Select all"}
          </button>
          <div className="flex-1" />
          {selectedIds.size > 0 && (
            <>
              <Button variant="ghost" size="sm" className="h-7 text-xs gap-1.5" onClick={bulkMarkAsRead}>
                <MailOpen className="h-3.5 w-3.5" />
                Mark read
              </Button>
              <Button variant="ghost" size="sm" className="h-7 text-xs gap-1.5 text-destructive hover:text-destructive" onClick={bulkDelete}>
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </Button>
            </>
          )}
          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={clearSelection}>
            <X className="h-4 w-4" />
          </Button>
        </div>
      ) : (
        <div className="flex items-center justify-between px-4 py-2.5 bg-card border-b flex-shrink-0">
          <div className="text-xs font-semibold text-muted-foreground" data-testid="text-conversation-count">
            {threads.length} conversation{threads.length !== 1 ? "s" : ""}
          </div>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" className="h-7 text-xs gap-1.5" onClick={toggleSelectMode}>
              <CheckSquare className="h-3.5 w-3.5" />
              Select
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="h-7 text-xs">
                  More
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {hasUnreadEmails && (
                  <DropdownMenuItem onClick={handleMarkAllAsRead}>
                    <CheckCheck className="h-4 w-4 mr-2" />
                    Mark all as read
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={handleDeleteAll} className="text-destructive focus:text-destructive">
                  <Trash2 className="h-4 w-4 mr-2" />
                  Delete all
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      )}
      <div className="flex-1 overflow-y-auto divide-y divide-border scroll-smooth-ios">
        {threads.map((thread) => {
          const email = thread.latest_email;
          const participantCount = getParticipantCount(email);
          const senderName = email.from_address.split('@')[0];
          const toAddresses = email.to_addresses.map(addr => addr.split('@')[0]).join(', ');
          const hasMultipleEmails = thread.emails.length > 1;
          
          return (
            <SwipeableEmailItem
              key={thread.thread_id}
              onSwipeLeft={() => deleteEmail(email.id)}
              onSwipeRight={() => toggleStar(email.id, email.is_starred)}
              rightIcon="star"
            >
            <div
              onClick={() => selectMode ? toggleSelectId(email.id) : onEmailSelect(email)}
              className={cn(
                "flex items-start gap-3 px-4 py-4 cursor-pointer transition-all duration-150 touch-active",
                selectedIds.has(email.id)
                  ? "bg-accent/60"
                  : thread.unread_count > 0
                    ? "bg-accent/30"
                    : "bg-card hover:bg-muted/40"
              )}
              data-testid={`row-email-${email.id}`}
            >
              {/* Checkbox or Avatar */}
              {selectMode ? (
                <button
                  onClick={e => { e.stopPropagation(); toggleSelectId(email.id); }}
                  className="flex-shrink-0 flex items-center justify-center h-10 w-10"
                >
                  {selectedIds.has(email.id)
                    ? <CheckSquare className="h-5 w-5 text-primary" />
                    : <Square className="h-5 w-5 text-muted-foreground" />
                  }
                </button>
              ) : (
              <Avatar className="h-10 w-10 flex-shrink-0">
                <AvatarFallback className="bg-primary text-primary-foreground text-sm font-bold">
                  {getInitials(email.from_address)}
                </AvatarFallback>
              </Avatar>
              )}
              
              {/* Email Content */}
              <div className="flex-1 min-w-0 overflow-hidden">
                {/* Sender and Time */}
                <div className="flex items-baseline justify-between gap-2 mb-1">
                  <div className="flex items-center gap-2 flex-1 min-w-0 overflow-hidden">
                    <span className={cn(
                      "text-sm truncate",
                      thread.unread_count > 0 ? "font-bold text-foreground" : "font-normal text-foreground"
                    )} data-testid={`text-email-sender-${email.id}`}>
                      {senderName}, {toAddresses}
                      {participantCount > 2 && (
                        <span className="ml-1 text-muted-foreground font-normal">
                          {participantCount}
                        </span>
                      )}
                      {hasMultipleEmails && (
                        <span className="ml-2 text-xs text-muted-foreground font-normal">
                          ({thread.emails.length})
                        </span>
                      )}
                    </span>
                    {email.is_important && (
                      <Badge variant="destructive" className="h-5 px-1.5 text-xs flex-shrink-0">
                        <AlertCircle className="h-3 w-3 mr-1" />
                        Important
                      </Badge>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground flex-shrink-0">
                    {formatTime(email.received_at || email.sent_at)}
                  </span>
                </div>
                
                {/* Subject */}
                <div className={cn(
                  "text-sm mb-1 truncate",
                  thread.unread_count > 0 ? "font-medium text-foreground" : "text-muted-foreground"
                )} data-testid={`text-email-subject-${email.id}`}>
                  {email.subject}
                </div>
                
                {/* Preview */}
                <div className="text-sm text-muted-foreground truncate">
                  {email.body_text?.substring(0, 100) || 'No preview available'}
                </div>
              </div>
              
              {/* Action Buttons */}
              <div className="flex items-center gap-1 flex-shrink-0">
                {isTrashFolder ? (
                  <>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        restoreEmail(email.id);
                      }}
                      className="h-8 w-8"
                      title="Restore"
                    >
                      <Undo2 className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteEmail(email.id);
                      }}
                      className="h-8 w-8 text-destructive hover:text-destructive"
                      title="Delete permanently"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleStar(email.id, email.is_starred);
                    }}
                    className="h-8 w-8"
                  >
                    <Star
                      className={`h-4 w-4 ${
                        email.is_starred ? "fill-yellow-500 text-yellow-500" : ""
                      }`}
                    />
                  </Button>
                )}
              </div>
            </div>
            </SwipeableEmailItem>
          );
        })}
      </div>
    </div>
  );
};
