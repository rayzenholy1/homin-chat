using Microsoft.EntityFrameworkCore;

namespace Homin;

public class User
{
    public int Id { get; set; }
    public required string Name { get; set; }
    public string PasswordHash { get; set; } = "";
}

public class Room
{
    public int Id { get; set; }
    public string? Title { get; set; }
    public string? DirectKey { get; set; }
    public List<User> Members { get; set; } = [];
    public List<Message> Messages { get; set; } = [];
}

public class Message
{
    public int Id { get; set; }
    public int RoomId { get; set; }
    public int AuthorId { get; set; }
    public User Author { get; set; } = null!;
    public required string Body { get; set; }
    public long Sent { get; set; } = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
}

public class ChatDb(DbContextOptions<ChatDb> options) : DbContext(options)
{
    public DbSet<User> Users => Set<User>();
    public DbSet<Room> Rooms => Set<Room>();
    public DbSet<Message> Messages => Set<Message>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<User>().HasIndex(user => user.Name).IsUnique();
        model.Entity<Room>().HasIndex(room => room.DirectKey).IsUnique();
        model.Entity<Room>().HasMany(room => room.Members).WithMany();
        model.Entity<Message>().HasIndex(message => new { message.RoomId, message.Id });
    }

    public IQueryable<Room> ForUser(int userId) =>
        Rooms.Where(room => room.Members.Any(user => user.Id == userId));
}
