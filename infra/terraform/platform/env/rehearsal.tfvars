# Cheapest shape that still exercises every resource. Destroy it after the rehearsal.
environment         = "rehearsal"
public_access       = true
api_cpu             = 256
api_memory          = 512
api_min_tasks       = 1
api_max_tasks       = 2
db_instance_class   = "db.t4g.micro"
db_storage_gb       = 20
db_max_storage_gb   = 20
high_availability   = false
cache_node_type     = "cache.t4g.micro"
deletion_protection = false
